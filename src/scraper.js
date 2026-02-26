import { Stagehand } from "@browserbasehq/stagehand";
import { z } from "zod";

// Schema for the contact information we want to extract from each site
const ContactInfoSchema = z.object({
  email: z
    .string()
    .describe(
      "The primary contact/business email address found on the page. Look for mailto: links, email addresses in text, header, footer, or contact sections. Return empty string if not found."
    ),
  linkedin: z
    .string()
    .describe(
      "The full LinkedIn URL (href) from any <a> link on the page that contains linkedin.com (e.g. company page or profile). Return the exact URL or empty string if none found."
    ),
  instagram: z
    .string()
    .describe(
      "The full Instagram URL (href) from any <a> link on the page that contains instagram.com. Return the exact URL or empty string if none found."
    ),
  facebook: z
    .string()
    .describe(
      "The full Facebook URL (href) from any <a> link on the page that contains facebook.com or fb.com. Return the exact URL or empty string if none found."
    ),
  contactFormPresent: z
    .boolean()
    .describe(
      "True if there is ANY form on this page that lets users send a message (e.g. fields for Name, Phone, Email, Message and a Submit/Send button). Includes 'Contact Us', 'Request Quote', 'Get a Quote' sections, or any form with inputs and a submit button. Return true even if the form is below the fold."
    ),
});

/**
 * Create and initialize a Stagehand instance connected to Browserbase.
 * Uses Gemini by default, falls back to OpenAI.
 */
async function createStagehand() {
  // Use provider/model format (e.g. "google/gemini-2.5-flash")
  let modelConfig;
  if (process.env.GEMINI_API_KEY) {
    modelConfig = {
      modelName: "google/gemini-2.5-flash",
      apiKey: process.env.GEMINI_API_KEY,
    };
    console.log("[scraper] Using Gemini model (google/gemini-2.5-flash).");
  } else if (process.env.OPENAI_API_KEY) {
    modelConfig = {
      modelName: "openai/gpt-4o",
      apiKey: process.env.OPENAI_API_KEY,
    };
    console.log("[scraper] Gemini key not found, using OpenAI model.");
  } else {
    throw new Error("No AI model API key found. Set GEMINI_API_KEY or OPENAI_API_KEY.");
  }

  const stagehand = new Stagehand({
    env: "BROWSERBASE",
    apiKey: process.env.BROWSERBASE_API_KEY,
    projectId: process.env.BROWSERBASE_PROJECT_ID,
    model: modelConfig,
    verbose: 0,
  });

  await stagehand.init();
  return stagehand;
}

/** True if the error indicates session/CDP disconnect (do not retry). */
function isSessionDisconnectError(err) {
  const msg = (err?.message ?? String(err)).toLowerCase();
  return (
    msg.includes("cdp") ||
    msg.includes("transport closed") ||
    msg.includes("socket-close") ||
    msg.includes("1006") ||
    (msg.includes("session") && msg.includes("completed"))
  );
}

/** Retry an async fn on 429 (rate limit) or transient errors only. Never retry on session/CDP disconnect. */
async function withRetry(fn, maxAttempts = 3) {
  let lastErr;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (isSessionDisconnectError(err)) {
        console.warn(`[scraper] Session disconnected, not retrying: ${err.message}`);
        throw err;
      }
      const is429 =
        err.message?.includes("429") ||
        err.status === 429 ||
        err.code === 429;
      const isRateLimit = is429 || (err.message?.toLowerCase().includes("rate limit"));
      if ((isRateLimit || err.message?.includes("ECONNRESET")) && attempt < maxAttempts) {
        const waitMs = Math.min(5000 * Math.pow(2, attempt - 1), 45000);
        console.warn(`[scraper] Attempt ${attempt} failed (${err.message}). Retrying in ${waitMs / 1000}s...`);
        await new Promise((r) => setTimeout(r, waitMs));
      } else {
        throw err;
      }
    }
  }
  throw lastErr;
}

/**
 * Normalize a URL to ensure it has a protocol prefix.
 */
function normalizeUrl(url) {
  if (!url) return null;
  let cleaned = url.trim();
  if (!cleaned) return null;
  // Add https:// if no protocol
  if (!cleaned.startsWith("http://") && !cleaned.startsWith("https://")) {
    cleaned = "https://" + cleaned;
  }
  return cleaned;
}

/**
 * Extract Facebook, LinkedIn, and Instagram hrefs from the page by scanning
 * all <a> tags in the DOM. Returns the first found URL per platform.
 * @param {import('@playwright/test').Page} page - Playwright page
 * @returns {{ facebook: string, linkedin: string, instagram: string }}
 */
async function extractSocialLinksFromPage(page) {
  const out = { facebook: "", linkedin: "", instagram: "" };
  try {
    const found = await page.evaluate(() => {
      const result = { facebook: "", linkedin: "", instagram: "" };
      const anchors = document.querySelectorAll('a[href]');
      const fbHosts = ["facebook.com", "fb.com", "fb.me"];
      const linkedinHost = "linkedin.com";
      const instagramHost = "instagram.com";

      for (const a of anchors) {
        const href = (a.getAttribute("href") || "").trim();
        if (!href || href.startsWith("#") || href.startsWith("javascript:")) continue;
        try {
          const url = new URL(href, document.baseURI || window.location.href);
          const host = url.hostname.toLowerCase();
          if (!result.instagram && host.includes(instagramHost)) {
            result.instagram = url.href;
          }
          if (!result.facebook && fbHosts.some((h) => host.includes(h))) {
            result.facebook = url.href;
          }
          if (!result.linkedin && host.includes(linkedinHost)) {
            result.linkedin = url.href;
          }
          if (result.instagram && result.facebook && result.linkedin) break;
        } catch (_) {
          // skip invalid URLs
        }
      }
      return result;
    });
    out.facebook = found.facebook || "";
    out.linkedin = found.linkedin || "";
    out.instagram = found.instagram || "";
  } catch (err) {
    console.warn("[scraper] extractSocialLinksFromPage failed:", err?.message);
  }
  return out;
}

/**
 * Extract username/handle from a social profile URL for sheet columns N, O, P.
 * Returns the part that identifies the page (e.g. instagram.com/ACME → "ACME").
 */
function parseSocialUsername(platform, url) {
  if (!url || typeof url !== "string") return "";
  const trimmed = url.trim();
  if (!trimmed) return "";
  try {
    const u = new URL(trimmed.startsWith("http") ? trimmed : "https://" + trimmed);
    const host = u.hostname.toLowerCase();
    const pathSegments = u.pathname.replace(/^\/+|\/+$/g, "").split("/").filter(Boolean);

    if (platform === "instagram") {
      if (host.includes("instagram.com") && pathSegments.length > 0) {
        return pathSegments[0]; // first segment is username
      }
    }
    if (platform === "facebook") {
      if ((host.includes("facebook.com") || host.includes("fb.com") || host.includes("fb.me")) && pathSegments.length > 0) {
        return pathSegments[0];
      }
    }
    if (platform === "linkedin") {
      if (host.includes("linkedin.com") && pathSegments.length > 0) {
        // company/name or in/name -> use last meaningful segment
        return pathSegments[pathSegments.length - 1] || pathSegments[0] || "";
      }
    }
  } catch (_) {
    // If URL parsing fails, return original so we don't lose data
    return trimmed;
  }
  return "";
}

/**
 * Scrape a single website for contact information.
 *
 * @param {string} rawUrl - the website URL to scrape
 * @returns {object} - { email, instagram, facebook, linkedin, contactForm }
 */
export async function scrapeWebsite(rawUrl) {
  const url = normalizeUrl(rawUrl);
  if (!url) {
    console.log(`[scraper] Skipping invalid URL: "${rawUrl}"`);
    return null;
  }

  let stagehand;
  try {
    stagehand = await createStagehand();
    const page = stagehand.context.pages()[0];

    // Navigate to the homepage
    console.log(`[scraper] Navigating to ${url} ...`);
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });

    // Wait a moment for dynamic content to load
    await new Promise((r) => setTimeout(r, 2000));

    // Extract contact info from the homepage (with retry on 429)
    console.log(`[scraper] Extracting contact info from homepage...`);
    let result;
    try {
      result = await withRetry(() =>
        stagehand.extract(
        `Find all contact information on this page. Search the entire page including header, footer, and body.

         1. Email - mailto: links, or email addresses in text (footer, header, "Email us", "CALL US", contact sections). Return the main business/contact email or empty string.
         2. LinkedIn - find any <a href="..."> whose URL contains linkedin.com. Return that full href URL or empty string.
         3. Instagram - find any <a href="..."> whose URL contains instagram.com. Return that full href URL or empty string.
         4. Facebook - find any <a href="..."> whose URL contains facebook.com or fb.com. Return that full href URL or empty string.
         5. Contact form on THIS page: Set contactFormPresent to TRUE if there is ANY web form on this page that allows sending a message to the business. This includes:
            - A form with fields like Name, Phone, Email, Message and a "Send" / "Submit" / "Request Quote" button
            - Sections titled "Contact Us", "Get a Quote", "Request a Quote", "Contact" that contain input fields and a submit button
            - Any <form> with input/textarea elements and a submit button (e.g. contact forms, quote forms). Scroll the page mentally or consider the full DOM—forms below the fold still count.
            Set to FALSE only if there is no such form on the current page at all.`,
          ContactInfoSchema
        )
      );
    } catch (extractErr) {
      console.warn(`[scraper] Extract failed on homepage: ${extractErr.message}`);
      result = { email: "", linkedin: "", instagram: "", facebook: "", contactFormPresent: false };
    }

    // Prefer social links found by scanning the page for actual <a href="..."> links
    const homepageSocial = await extractSocialLinksFromPage(page);
    if (homepageSocial.instagram) result.instagram = homepageSocial.instagram;
    if (homepageSocial.facebook) result.facebook = homepageSocial.facebook;
    if (homepageSocial.linkedin) result.linkedin = homepageSocial.linkedin;

    // Only hit /contact when email is missing to shorten session time
    if (!result.email) {
      try {
        // Try to navigate to common contact pages
        const contactUrl = new URL("/contact", url).href;
        console.log(`[scraper] Checking ${contactUrl} for more info...`);
        await page.goto(contactUrl, {
          waitUntil: "domcontentloaded",
          timeout: 15000,
        });
        await new Promise((r) => setTimeout(r, 2000));

        const contactResult = await withRetry(() =>
          stagehand.extract(
            `Find contact info. Email. For social: return the full href URL of any <a> link containing linkedin.com, instagram.com, or facebook.com/fb.com. contactFormPresent: true if this page has a form with inputs and submit button; false otherwise.`,
            ContactInfoSchema
          )
        );

        // Merge results - prefer non-empty values from contact page
        if (contactResult.email && !result.email) result.email = contactResult.email;
        if (contactResult.linkedin && !result.linkedin) result.linkedin = contactResult.linkedin;
        if (contactResult.instagram && !result.instagram) result.instagram = contactResult.instagram;
        if (contactResult.facebook && !result.facebook) result.facebook = contactResult.facebook;
        if (contactResult.contactFormPresent) result.contactFormPresent = true;

        // Also scan contact page DOM for social hrefs and fill any still missing
        const contactSocial = await extractSocialLinksFromPage(page);
        if (!result.instagram && contactSocial.instagram) result.instagram = contactSocial.instagram;
        if (!result.facebook && contactSocial.facebook) result.facebook = contactSocial.facebook;
        if (!result.linkedin && contactSocial.linkedin) result.linkedin = contactSocial.linkedin;
      } catch (contactErr) {
        console.warn(`[scraper] Contact page failed (using homepage result): ${contactErr.message}`);
      }
    }

    // Parse usernames from social URLs for columns N (Instagram), O (Facebook), P (LinkedIn)
    const instagramUsername = parseSocialUsername("instagram", result.instagram || "");
    const facebookUsername = parseSocialUsername("facebook", result.facebook || "");
    const linkedinUsername = parseSocialUsername("linkedin", result.linkedin || "");

    return {
      email: result.email || "",
      instagram: instagramUsername,
      facebook: facebookUsername,
      linkedin: linkedinUsername,
      contactForm: result.contactFormPresent ? "Yes" : "No",
    };
  } catch (err) {
    console.error(`[scraper] Error scraping ${url}: ${err.message}`);
    return {
      email: "",
      instagram: "",
      facebook: "",
      linkedin: "",
      contactForm: "",
    };
  } finally {
    if (stagehand) {
      try {
        await stagehand.close();
      } catch (closeErr) {
        // Ignore close errors
      }
    }
  }
}
