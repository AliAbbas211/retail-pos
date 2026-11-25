/**
 * Calendar day containing `date`, in shop time. Default offset is Pakistan (UTC+5, no DST).
 * `start` is inclusive, `endExclusive` is the first instant of the next day.
 */
export function dayBounds(date: Date, utcOffsetMinutes = 300): { start: Date; endExclusive: Date } {
  const shift = utcOffsetMinutes * 60_000;
  const local = new Date(date.getTime() + shift);
  const y = local.getUTCFullYear();
  const m = local.getUTCMonth();
  const d = local.getUTCDate();
  return {
    start: new Date(Date.UTC(y, m, d) - shift),
    endExclusive: new Date(Date.UTC(y, m, d + 1) - shift),
  };
}
