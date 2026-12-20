/** Dates and times as the studio says them. The API gives local dates (YYYY-MM-DD) and times (HH:MM). */
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export const parseDate = (d: string) => { const [y, m, day] = d.split("-").map(Number); return new Date(Date.UTC(y!, m! - 1, day!)); };
export const toDate = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (d: string, n: number) => { const x = parseDate(d); x.setUTCDate(x.getUTCDate() + n); return toDate(x); };
export const addMonths = (d: string, n: number) => { const x = parseDate(d); return toDate(new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + n, 1))); };
export const weekday = (d: string) => parseDate(d).getUTCDay();
/** Monday of the week the date is in. */
export const weekStart = (d: string) => addDays(d, -((weekday(d) + 6) % 7));
export const monthStart = (d: string) => `${d.slice(0, 8)}01`;
export const sameMonth = (a: string, b: string) => a.slice(0, 7) === b.slice(0, 7);

export const dowShort = (d: string) => DOW[weekday(d)]!;
export const dayNum = (d: string) => parseDate(d).getUTCDate();
export const longDay = (d: string) => `${DAY[weekday(d)]} ${dayNum(d)} ${MONTH[parseDate(d).getUTCMonth()]}`;
export const shortDay = (d: string) => `${DOW[weekday(d)]} ${dayNum(d)} ${MON[parseDate(d).getUTCMonth()]}`;
export const monthLabel = (d: string) => `${MONTH[parseDate(d).getUTCMonth()]} ${parseDate(d).getUTCFullYear()}`;
export const weekLabel = (d: string) => {
  const a = weekStart(d), b = addDays(a, 6), A = parseDate(a), B = parseDate(b);
  return A.getUTCMonth() === B.getUTCMonth() ? `${A.getUTCDate()} – ${B.getUTCDate()} ${MON[B.getUTCMonth()]} ${B.getUTCFullYear()}` : `${A.getUTCDate()} ${MON[A.getUTCMonth()]} – ${B.getUTCDate()} ${MON[B.getUTCMonth()]} ${B.getUTCFullYear()}`;
};

/** "07:00" → "7am", "12:30" → "12:30pm". */
export function clock(hm: string) {
  const [h, m] = hm.split(":").map(Number) as [number, number];
  const suffix = h < 12 ? "am" : "pm";
  const h12 = h % 12 || 12;
  return m ? `${h12}:${String(m).padStart(2, "0")}${suffix}` : `${h12}${suffix}`;
}
export const minutesBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 60000);
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** Today in the studio's time zone. */
export const todayIn = (timezone: string) => new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
