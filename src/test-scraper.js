/**
 * One-off test: scrape a single URL and print results + sheet column mapping.
 * Run: node src/test-scraper.js [url]
 * Default URL: https://www.example.com (replace with a site that has social links to test)
 */
import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";
import { scrapeWebsite } from "./scraper.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, "../.env") });

// Sheet columns (where results are written when running full flow)
const SHEET_COLUMNS = {
  email: "E",
  instagram: "N",
  facebook: "O",
  linkedin: "P",
  contactForm: "Q",
};

const testUrl = process.argv[2] || "https://www.example.com";

async function main() {
  console.log("Test scrape – single URL (no sheet write)\n");
  console.log("Target URL:", testUrl);
  console.log("");

  const result = await scrapeWebsite(testUrl);
  if (!result) {
    console.log("Scraper returned null (invalid URL or error).");
    return;
  }

  console.log("--- Results (what would be written to the sheet) ---\n");
  console.log(`  Column ${SHEET_COLUMNS.email} (Email):     ${result.email || "(none)"}`);
  console.log(`  Column ${SHEET_COLUMNS.instagram} (Instagram): ${result.instagram || "(none)"}`);
  console.log(`  Column ${SHEET_COLUMNS.facebook} (Facebook):  ${result.facebook || "(none)"}`);
  console.log(`  Column ${SHEET_COLUMNS.linkedin} (LinkedIn):  ${result.linkedin || "(none)"}`);
  console.log(`  Column ${SHEET_COLUMNS.contactForm} (Contact):   ${result.contactForm || "(none)"}`);
  console.log("\n--- Sheet mapping ---");
  console.log("  Results sheet name: 'Results'");
  console.log("  Email → E, Instagram → N, Facebook → O, LinkedIn → P, Contact form → Q");
  console.log("  (Row number comes from the row being processed; Website URL is read from column J.)");
}

main().catch((err) => {
  console.error("Test failed:", err);
  process.exit(1);
});
