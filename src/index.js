import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";
import { readSheet, writeRowResults } from "./sheets.js";
import { scrapeWebsite } from "./scraper.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, "../.env") });

// Column indices (0-based)
const COL_WEBSITE = 9; // Column J (website)
const COL_EMAIL = 4; // Column E
const COL_INSTAGRAM = 13; // Column N
const COL_FACEBOOK = 14; // Column O
const COL_LINKEDIN = 15; // Column P
const COL_CONTACT = 16; // Column Q

// Configurable delay between site visits (ms) to avoid rate limiting (429)
const DELAY_BETWEEN_SITES_MS = 6000;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

/** Retry on 429 (rate limit) or transient errors only. Never retry on session/CDP disconnect. */
async function withRetry(fn, maxAttempts = 3) {
  let lastErr;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (isSessionDisconnectError(err)) {
        console.warn(`[main] Session disconnected, not retrying: ${err.message}`);
        throw err;
      }
      const is429 = err.message?.includes("429") || err.code === 429;
      const isRateLimit = is429 || err.message?.toLowerCase().includes("rate limit");
      if ((isRateLimit || err.message?.includes("ECONNRESET")) && attempt < maxAttempts) {
        const waitMs = Math.min(5000 * Math.pow(2, attempt - 1), 45000);
        console.warn(`[main] Attempt ${attempt} failed. Retrying in ${waitMs / 1000}s...`);
        await sleep(waitMs);
      } else {
        throw err;
      }
    }
  }
  throw lastErr;
}

/** Per-site timeout (ms) to avoid holding a session too long. */
const PER_SITE_TIMEOUT_MS = 90000;

/**
 * Check if a row already has enrichment data in any of the output columns.
 */
function isRowProcessed(row) {
  const email = (row[COL_EMAIL] || "").trim();
  const instagram = (row[COL_INSTAGRAM] || "").trim();
  const facebook = (row[COL_FACEBOOK] || "").trim();
  const linkedin = (row[COL_LINKEDIN] || "").trim();
  const contact = (row[COL_CONTACT] || "").trim();

  // Consider processed if ANY output column has data
  return !!(email || instagram || facebook || linkedin || contact);
}

async function main() {
  console.log("=== Lead Enrichment Script ===\n");

  // 1. Read all rows from the Google Sheet
  console.log("[main] Reading data from Google Sheet...");
  let rows;
  try {
    rows = await readSheet();
  } catch (err) {
    console.error(`[main] Failed to read Google Sheet: ${err.message}`);
    process.exit(1);
  }

  if (rows.length <= 1) {
    console.log("[main] No data rows found (only header or empty). Exiting.");
    return;
  }

  // Row 0 is the header
  const header = rows[0];
  const dataRows = rows.slice(1);

  console.log(`[main] Found ${dataRows.length} data rows.`);
  console.log(`[main] Header: ${header.join(" | ")}\n`);

  // 2. Loop through each row
  let processed = 0;
  let skipped = 0;
  let errors = 0;

  for (let i = 0; i < dataRows.length; i++) {
    const row = dataRows[i];
    const rowNumber = i + 2; // 1-based, +1 for header
    const website = (row[COL_WEBSITE] || "").trim();

    // Skip rows without a website URL
    if (!website) {
      console.log(`[main] Row ${rowNumber}: No website URL, skipping.`);
      skipped++;
      continue;
    }

    // Skip already-processed rows
    if (isRowProcessed(row)) {
      console.log(`[main] Row ${rowNumber}: Already processed (${website}), skipping.`);
      skipped++;
      continue;
    }

    try {
      console.log(`\n[main] Row ${rowNumber}: Processing ${website} ...`);

      // 3. Scrape the website (with per-site timeout and retry on 429 only)
      const result = await Promise.race([
        withRetry(() => scrapeWebsite(website)),
        sleep(PER_SITE_TIMEOUT_MS).then(() => {
          throw new Error("Per-site timeout (90s)");
        }),
      ]);

      if (!result) {
        console.log(`[main] Row ${rowNumber}: No result returned, skipping.`);
        errors++;
        continue;
      }

      // Log what we found
      console.log(`[main] Row ${rowNumber} results:`);
      console.log(`  Email:    ${result.email || "(none)"}`);
      console.log(`  Instagram: ${result.instagram || "(none)"}`);
      console.log(`  Facebook:  ${result.facebook || "(none)"}`);
      console.log(`  LinkedIn:  ${result.linkedin || "(none)"}`);
      console.log(`  Contact:   ${result.contactForm}`);

      // 4. Write results back to the Google Sheet
      await withRetry(() => writeRowResults(rowNumber, result));
      processed++;
    } catch (err) {
      console.error(`[main] Row ${rowNumber} failed:`, err.message);
      errors++;
    }

    // Delay between sites
    if (i < dataRows.length - 1) {
      await sleep(DELAY_BETWEEN_SITES_MS);
    }
  }

  // 5. Summary
  console.log("\n=== Summary ===");
  console.log(`  Total data rows: ${dataRows.length}`);
  console.log(`  Processed:       ${processed}`);
  console.log(`  Skipped:         ${skipped}`);
  console.log(`  Errors:          ${errors}`);
  console.log("=== Done ===");
}

main().catch((err) => {
  console.error("[main] Fatal error:", err);
  process.exit(1);
});
