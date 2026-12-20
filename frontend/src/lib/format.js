const nf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

/** 2500000 -> "2,500,000" */
export const formatNumber = (n) => nf.format(Math.round(Number(n) || 0));

/** 2500000 -> "LKR 2,500,000" */
export const formatLKR = (n) => `LKR ${formatNumber(n)}`;

/** 2500000 -> "LKR 2.5M", 450000 -> "LKR 450K" (for compact summaries). */
export function formatLKRShort(n) {
  const v = Number(n) || 0;
  if (v >= 1_000_000) return `LKR ${+(v / 1_000_000).toFixed(1)}M`;
  if (v >= 1_000) return `LKR ${Math.round(v / 1_000)}K`;
  return formatLKR(v);
}

/** 12 -> "12.0% p.a.", 12.75 -> "12.75% p.a." */
export function formatRate(rate) {
  const r = Number(rate) || 0;
  const s = Number.isInteger(r * 10) ? r.toFixed(1) : r.toFixed(2);
  return `${s}% p.a.`;
}

/** Parses user-typed money ("1,500,000") into a number; empty -> 0. */
export const parseMoney = (s) => Number(String(s ?? '').replace(/[^0-9.]/g, '')) || 0;

/** "Horizon Bank" -> "HB" */
export function initials(name) {
  return String(name || '')
    .replace(/\(.*?\)/g, '')
    .split(/\s+/)
    .filter((w) => /^[A-Za-z]/.test(w))
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('') || '?';
}

/** "2026-09-24" -> "24 Sep 2026"; anything unparseable is returned as-is (empty string for null). */
export function formatDate(d) {
  if (!d) return '';
  const t = new Date(d);
  if (Number.isNaN(t.getTime())) return String(d);
  return t.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

/** Offer's rate type as a badge label: 'FIXED' | 'VARIABLE' | 'FLAT' | ''. */
export const rateTypeLabel = (t) => (t === 'fixed' ? 'FIXED' : t === 'variable' ? 'VARIABLE' : t === 'flat' ? 'FLAT' : '');
