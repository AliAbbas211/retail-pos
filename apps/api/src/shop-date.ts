/** Shop calendar days (YYYY-MM-DD). Shop time is Pakistan, UTC+5 without daylight saving. */
const SHOP_OFFSET_MS = 5 * 60 * 60_000;
const DAY_MS = 24 * 60 * 60_000;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** The shop day an instant falls on. */
export const shopDateOf = (d: Date): string => new Date(d.getTime() + SHOP_OFFSET_MS).toISOString().slice(0, 10);

/** First instant of a shop day, or undefined when the text is not a real calendar date. */
export function startOfShopDay(date: string): Date | undefined {
  const m = DATE_PATTERN.exec(date);
  if (!m) return undefined;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const utc = Date.UTC(y, mo - 1, d);
  const check = new Date(utc);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return undefined;
  return new Date(utc - SHOP_OFFSET_MS);
}

/** The shop day `days` after (or before, when negative) the given one. */
export const addShopDays = (date: string, days: number): string => shopDateOf(new Date(startOfShopDay(date)!.getTime() + days * DAY_MS));

export const nextShopDate = (date: string): string => addShopDays(date, 1);
