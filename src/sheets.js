import { google } from "googleapis";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, "../.env") });

const SPREADSHEET_ID = process.env.GOOGLE_SHEETS_ID;
const SHEET_NAME = "Results";

let _sheetsClient = null;

/**
 * Build an authenticated Google Sheets client using a service account.
 * Checks GOOGLE_APPLICATION_CREDENTIALS env, then lead-enrichment-browserbase-3db7b831fc70.json, then credentials.json.
 */
function getSheetsClient() {
  if (_sheetsClient) return _sheetsClient;

  const rootDir = path.resolve(__dirname, "..");
  const candidates = [
    process.env.GOOGLE_APPLICATION_CREDENTIALS,
    path.join(rootDir, "lead-enrichment-browserbase-3db7b831fc70.json"),
    path.join(rootDir, "credentials.json"),
  ].filter(Boolean);

  const resolvedPath = candidates.find((p) => fs.existsSync(p));

  if (resolvedPath) {
    const auth = new google.auth.GoogleAuth({
      keyFile: resolvedPath,
      scopes: ["https://www.googleapis.com/auth/spreadsheets"],
    });
    _sheetsClient = google.sheets({ version: "v4", auth });
    console.log("[sheets] Authenticated via service account.");
    return _sheetsClient;
  }

  // Fallback: API key (read-only)
  const apiKey = process.env.GOOGLE_SHEETS_API_KEY;
  if (!apiKey) {
    throw new Error(
      "No service account key file and no GOOGLE_SHEETS_API_KEY found. Place lead-enrichment-browserbase-3db7b831fc70.json in project root or set GOOGLE_APPLICATION_CREDENTIALS."
    );
  }
  console.warn(
    "[sheets] No service account key found - using API key (read-only mode). Writing will fail."
  );
  _sheetsClient = google.sheets({ version: "v4", auth: apiKey });
  return _sheetsClient;
}

/**
 * Read all rows from the Leads sheet (columns A through Q).
 * Returns an array of row arrays. Row 0 is the header row.
 */
export async function readSheet() {
  const sheets = getSheetsClient();
  const range = `${SHEET_NAME}!A:Q`;

  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: SPREADSHEET_ID,
    range,
  });

  const rows = res.data.values;
  if (!rows || rows.length === 0) {
    console.log("[sheets] No data found in sheet.");
    return [];
  }
  console.log(`[sheets] Read ${rows.length} rows (including header).`);
  return rows;
}

/**
 * Write enrichment results for a given row number (1-based, includes header).
 * Row 1 = header, row 2 = first data row.
 *
 * @param {number} rowNumber - the 1-based row in the sheet
 * @param {object} data - { email, instagram, facebook, linkedin, contactForm }
 */
export async function writeRowResults(rowNumber, data) {
  const sheets = getSheetsClient();

  // Build batch update data
  const updates = [];

  if (data.email !== undefined) {
    updates.push({
      range: `${SHEET_NAME}!E${rowNumber}`,
      values: [[data.email || ""]],
    });
  }
  if (data.instagram !== undefined) {
    updates.push({
      range: `${SHEET_NAME}!N${rowNumber}`,
      values: [[data.instagram || ""]],
    });
  }
  if (data.facebook !== undefined) {
    updates.push({
      range: `${SHEET_NAME}!O${rowNumber}`,
      values: [[data.facebook || ""]],
    });
  }
  if (data.linkedin !== undefined) {
    updates.push({
      range: `${SHEET_NAME}!P${rowNumber}`,
      values: [[data.linkedin || ""]],
    });
  }
  if (data.contactForm !== undefined) {
    updates.push({
      range: `${SHEET_NAME}!Q${rowNumber}`,
      values: [[data.contactForm || ""]],
    });
  }

  if (updates.length === 0) return;

  await sheets.spreadsheets.values.batchUpdate({
    spreadsheetId: SPREADSHEET_ID,
    requestBody: {
      valueInputOption: "USER_ENTERED",
      data: updates,
    },
  });

  console.log(`[sheets] Updated row ${rowNumber} with ${updates.length} fields.`);
}
