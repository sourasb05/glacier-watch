// Pure formatting helpers (no DOM).
export const NA = 'n/a';

export function isNum(v) { return typeof v === 'number' && Number.isFinite(v); }

export function fmtNumber(v, decimals = 1) {
  if (!isNum(v)) return NA;
  return v.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

// Area in km2: 1 decimal, or 3 significant figures when below 1.
export function fmtArea(v) {
  if (!isNum(v)) return NA;
  if (v === 0) return '0';
  if (Math.abs(v) < 1) return String(Number(v.toPrecision(3)));
  return fmtNumber(v, 1);
}

export function fmtSigned(v, decimals = 1) {
  if (!isNum(v)) return NA;
  const s = fmtNumber(Math.abs(v), decimals);
  if (v > 0 && Number(Math.abs(v).toFixed(decimals)) !== 0) return '+' + s;
  if (v < 0 && Number(Math.abs(v).toFixed(decimals)) !== 0) return '−' + s;
  return s;
}

export function fmtPct(v, decimals = 1) {
  if (!isNum(v)) return NA;
  return fmtSigned(v, decimals) + '%';
}

export function displayName(g) {
  if (g && g.name) return g.name;
  return `Unnamed glacier (${g && g.id ? g.id : '?'})`;
}

export function labelOf(obs) {
  if (!obs) return '';
  return obs.label != null && obs.label !== '' ? String(obs.label) : String(obs.year);
}

export function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function fmtDateTime(iso) {
  if (!iso) return 'unknown';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
