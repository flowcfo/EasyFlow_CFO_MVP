/**
 * Small helpers for picking cells out of the ranges Microsoft Graph returns.
 * Graph gives each range as a 2D array: dates are Excel serial numbers, empty cells are "".
 */

export const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
export const text = (v) => (v == null ? '' : String(v).trim());

/** Excel serial date -> 'YYYY-MM-DD' (or null). */
export function excelDateToIso(serial) {
  if (typeof serial !== 'number' || !Number.isFinite(serial) || serial < 20000 || serial > 80000) return null;
  const ms = Math.round((serial - 25569) * 86400 * 1000);
  return new Date(ms).toISOString().slice(0, 10);
}

function split(address) {
  const m = /^([A-Z]+)(\d+)$/.exec(address);
  const col = [...m[1]].reduce((n, ch) => n * 26 + (ch.charCodeAt(0) - 64), 0);
  return [Number(m[2]), col];
}

/** Cell from a range's 2D values, by its real address (e.g. 'B10') and the range's top-left cell. */
export function cellAt(values, topLeft, address) {
  const [r0, c0] = split(topLeft);
  const [r, c] = split(address);
  return values?.[r - r0]?.[c - c0];
}

/** A reader for one range: reader('B10') -> that cell's value. */
export const reader = (values, topLeft) => (address) => cellAt(values, topLeft, address);

/** Column letters for a 1-based column number (1 -> A, 27 -> AA). */
export function colLetter(n) {
  let s = '';
  while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
  return s;
}
