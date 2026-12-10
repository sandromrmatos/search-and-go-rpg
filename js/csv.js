/**
 * Small RFC 4180-style CSV parser. Handles quoted fields, escaped quotes ("")
 * and CRLF line endings, so files saved from Excel load the same as files
 * written by hand.
 *
 * Returns an array of objects keyed by the (trimmed) header row. Empty lines
 * are skipped.
 */
export function parseCSV(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  // Excel sometimes writes a byte-order mark; it would end up in the first header.
  const src = text.replace(/^\uFEFF/, '');

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') { inQuotes = true; continue; }
    if (ch === ',') { row.push(field); field = ''; continue; }
    if (ch === '\r') continue;
    if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; continue; }
    field += ch;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }

  const nonEmpty = rows.filter(r => r.some(c => c.trim() !== ''));
  if (!nonEmpty.length) return [];
  const header = nonEmpty[0].map(h => h.trim());
  return nonEmpty.slice(1).map((r, idx) => {
    const obj = { _line: idx + 2 };
    header.forEach((h, i) => { obj[h] = (r[i] ?? '').trim(); });
    // More cells than headers means an unquoted comma in a text cell.
    if (r.length > header.length) obj._overflow = r.length - header.length;
    return obj;
  });
}

/** "25%" -> 0.25, "0.25" -> 0.25, "25" -> 0.25 (values above 1 are read as percentages). */
export function parsePct(v, fallback = 0) {
  if (v == null || v === '') return fallback;
  const s = String(v).trim();
  const n = parseFloat(s.replace('%', ''));
  if (!Number.isFinite(n)) return fallback;
  if (s.endsWith('%') || n > 1) return n / 100;
  return n;
}

export function parseIntOr(v, fallback = 0) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : fallback;
}
