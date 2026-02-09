import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";
import { readSheet } from "./sheets.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, "../.env") });

async function test() {
  console.log("Testing Google Sheets read...");
  console.log(`Sheet ID: ${process.env.GOOGLE_SHEETS_ID}`);
  
  const rows = await readSheet();
  
  if (rows.length === 0) {
    console.log("No rows found.");
    return;
  }
  
  console.log(`\nHeader: ${rows[0].join(" | ")}`);
  console.log(`Total rows: ${rows.length}`);
  
  // Show first 5 data rows, specifically column D (index 3)
  console.log("\nFirst data rows (Column D = websites):");
  for (let i = 1; i < Math.min(rows.length, 6); i++) {
    const website = rows[i][3] || "(empty)";
    const email = rows[i][4] || "(empty)";
    console.log(`  Row ${i + 1}: Website=${website} | Email=${email}`);
  }
}

test().catch(err => {
  console.error("Test failed:", err.message);
  process.exit(1);
});
