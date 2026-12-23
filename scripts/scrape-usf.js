/**
 * USF Pidrakhuyka Kill Board Scraper — PRODUCTION v4
 * ---------------------------------------------------
 * Records the previous, completed day. Page reading and checks live in
 * usf-killboard.js. Rows already in the sheet for that day are overwritten,
 * because earlier versions stored the day while it was still in progress.
 *
 * node scrape-usf.js --dry-run   prints the rows without touching the sheet
 */

const { google } = require('googleapis');
const { BASE_URL: DATA_URL, scrapePreviousDay } = require('./usf-killboard');

const SOURCE_LABEL   = 'USF Pidrakhuyka';
const SHEET_TAB      = 'UAV';
const SPREADSHEET_ID = process.env.SPREADSHEET_ID;
const DRY_RUN        = process.argv.includes('--dry-run');

// ── GOOGLE SHEETS AUTH ────────────────────────────────────
async function getSheetsClient() {
  const credentials = JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_JSON);
  const auth = new google.auth.GoogleAuth({
    credentials,
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
  });
  return google.sheets({ version: 'v4', auth });
}

async function ensureHeaders(sheets) {
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: SPREADSHEET_ID,
    range: `${SHEET_TAB}!A1:I1`,
  });
  const existing = (res.data.values || [])[0] || [];
  if (!existing.length || existing[0] !== 'date') {
    await sheets.spreadsheets.values.update({
      spreadsheetId: SPREADSHEET_ID,
      range: `${SHEET_TAB}!A1:I1`,
      valueInputOption: 'USER_ENTERED',
      requestBody: {
        values: [['date', 'system', 'target', 'type', 'loc', 'outcome', 'notes', 'src', 'srcl']],
      },
    });
    console.log('Headers written.');
  }
}

/** Maps "date|target" to the sheet row numbers that hold it. */
async function getExistingRows(sheets) {
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: SPREADSHEET_ID,
    range: `${SHEET_TAB}!A:C`,
  });
  const found = new Map();
  (res.data.values || []).forEach((r, i) => {
    if (i > 0) found.set(`${(r[0]||'').trim()}|${(r[2]||'').trim()}`, i + 1);
  });
  return found;
}

async function saveRows(sheets, rows) {
  const existing = await getExistingRows(sheets);
  const updates = [], additions = [];
  for (const r of rows) {
    const line = existing.get(`${r[0]}|${r[2]}`);
    if (line) updates.push({ range: `${SHEET_TAB}!A${line}:I${line}`, values: [r] });
    else additions.push(r);
  }
  if (updates.length) {
    await sheets.spreadsheets.values.batchUpdate({
      spreadsheetId: SPREADSHEET_ID,
      requestBody: { valueInputOption: 'USER_ENTERED', data: updates },
    });
  }
  if (additions.length) {
    await sheets.spreadsheets.values.append({
      spreadsheetId: SPREADSHEET_ID,
      range: `${SHEET_TAB}!A:I`,
      valueInputOption: 'USER_ENTERED',
      requestBody: { values: additions },
    });
  }
  console.log(`Updated ${updates.length} rows, added ${additions.length}.`);
}

function categoriseTarget(category) {
  const c = category.toLowerCase();
  if (c.includes('personnel'))                                              return 'Personnel';
  if (c.includes('tank'))                                                   return 'Tank / AFV';
  if (c.includes('apc') || c.includes('ifv') || c.includes('afv'))         return 'Tank / AFV';
  if (c.includes('artillery') || c.includes('guns') || c.includes('howitzer')
    || c.includes('mortar') || c.includes('mrls') || c.includes('mlrs'))                         return 'Artillery';
  if (c.includes('sam') || c.includes('spad') || c.includes('radar')
    || c.includes('ew'))                                                    return 'Air defence';
  if (c.includes('shahed') || c.includes('gerbera') || c.includes('wing')
    || c.includes('copter') || c.includes('uav') || c.includes('aircraft') || c.includes('drone') || c.includes('launch')) return 'Drone / Aircraft';
  if (c.includes('vehicle') || c.includes('logistics') || c.includes('motorcycle') || c.includes('buggy')) return 'Logistics';
  if (c.includes('depot') || c.includes('ammo') || c.includes('fuel'))     return 'Logistics';
  if (c.includes('shelter') || c.includes('dugout')
    || c.includes('infrastructure'))                                        return 'Fortification';
  if (c.includes('antenna') || c.includes('network') || c.includes('camera')) return 'Electronics';
  return 'Other';
}

// ── ROWS ──────────────────────────────────────────────────
function buildRows(d) {
  const row = (target, type, outcome, notes) =>
    [d.date, 'FPV / UAV (USF)', target, type, 'Eastern Front', outcome, notes, DATA_URL, SOURCE_LABEL];

  return [
    row('TOTAL — All targets', 'Summary',
      `${d.destroyed} destroyed, ${d.hit} damaged`,
      `Complete day. Damaged: ${d.hit}. Destroyed: ${d.destroyed}. Strike flights: ${d.strike}. Recon flights: ${d.recon}.`),
    row('Enemy personnel (summary)', 'Personnel',
      `${d.killed} killed, ${d.wounded} wounded (${d.personnel} total hit)`,
      `Complete day. Personnel hit: ${d.personnel}. Killed: ${d.killed}. Wounded: ${d.wounded}.`),
    ...d.categories.filter(c => c.hit > 0 || c.destroyed > 0).map(c =>
      row(c.name, categoriseTarget(c.name),
        c.destroyed > 0 ? `${c.destroyed} destroyed, ${c.hit} damaged` : `${c.hit} damaged`,
        `Complete day. Damaged: ${c.hit}. Destroyed: ${c.destroyed}. Source: USF Pidrakhuyka daily report.`)),
  ];
}

// ── MAIN ──────────────────────────────────────────────────
async function main() {
  if (!DRY_RUN && !SPREADSHEET_ID) throw new Error('SPREADSHEET_ID not set');
  if (!DRY_RUN && !process.env.GOOGLE_SERVICE_ACCOUNT_JSON) throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON not set');

  const day = await scrapePreviousDay();
  console.log(`${day.date}: ${day.hit} hit, ${day.destroyed} destroyed, ${day.strike} strike and ${day.recon} recon missions`);
  const rows = buildRows(day);

  if (DRY_RUN) {
    rows.forEach(r => console.log(`${r[0]} | ${r[2]} | ${r[3]} | ${r[5]}`));
    return;
  }
  const sheets = await getSheetsClient();
  await ensureHeaders(sheets);
  await saveRows(sheets, rows);
}

main().catch(err => {
  console.error('Fatal error:', err.message);
  process.exit(1);
});
