/**
 * All money in this system is an integer number of paisa (1 Rs = 100 paisa).
 * Never store or compute money as floating-point rupees.
 */
export type Paisa = number;

export function assertPaisa(value: number, label = 'amount'): void {
  if (!Number.isFinite(value) || !Number.isInteger(value)) {
    throw new RangeError(`${label} must be an integer number of paisa, got ${value}`);
  }
}

/** Convert rupees (possibly fractional, e.g. 10.05) to integer paisa. */
export function rs(rupees: number): Paisa {
  if (!Number.isFinite(rupees)) {
    throw new RangeError(`rupees must be a finite number, got ${rupees}`);
  }
  return Math.round(rupees * 100);
}

/**
 * `percent` of `amount`, rounded half-up to a whole paisa.
 * Percent is taken to 2 decimal places (e.g. 2.5, 7.25).
 * Uses integer arithmetic so results do not drift with floating point.
 */
export function percentOf(amount: Paisa, percent: number): Paisa {
  assertPaisa(amount, 'amount');
  if (amount < 0) throw new RangeError(`amount must not be negative, got ${amount}`);
  if (!Number.isFinite(percent) || percent < 0) {
    throw new RangeError(`percent must be a non-negative number, got ${percent}`);
  }
  const hundredths = Math.round(percent * 100); // 2.5% -> 250
  return Math.floor((amount * hundredths + 5_000) / 10_000);
}

function group(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** "Rs. 1,516" or "Rs. 1,516.50" (decimals only when there are paisa). */
export function formatRs(paisa: Paisa): string {
  assertPaisa(paisa);
  const sign = paisa < 0 ? '-' : '';
  const abs = Math.abs(paisa);
  const rupees = Math.floor(abs / 100);
  const rem = abs % 100;
  const decimals = rem === 0 ? '' : `.${String(rem).padStart(2, '0')}`;
  return `${sign}Rs. ${group(rupees)}${decimals}`;
}
