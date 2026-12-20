// Indian number formatting (Stage 6 §C3): ₹1,23,456 and units always shown.
const nf = (dp: number) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: dp, minimumFractionDigits: 0 });

export const num = (x: number | null | undefined, dp = 0) => (x === null || x === undefined || !Number.isFinite(x) ? '—' : nf(dp).format(x));
export const inr = (x: number | null | undefined) => (x === null || x === undefined || !Number.isFinite(x) ? '—' : '₹' + nf(0).format(Math.round(x)));
export const kg = (x: number | null | undefined, dp = 1) => (x === null || x === undefined ? '—' : `${num(x, dp)} kg`);
export const pct = (x: number | null | undefined, dp = 1) => (x === null || x === undefined || !Number.isFinite(x) ? '—' : `${num(x, dp)}%`);
export const qty = (x: number | null | undefined, unit: string) => (x === null || x === undefined ? '—' : `${num(x, unit === 'pcs' ? 0 : 1)} ${unit}`);

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export function dateLabel(iso: string, withWeekday = true) {
  const [y, m, d] = iso.split('-').map(Number);
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${withWeekday ? WD[wd] + ' ' : ''}${d} ${MONTHS[m - 1]} ${y}`;
}
export const shortDate = (iso: string) => { const [, m, d] = iso.split('-').map(Number); return `${d} ${MONTHS[m - 1]}`; };
