/** The per-unit price after taking `percent` off `listPrice` (both in paisa), rounded to the nearest paisa. */
export function priceAfterPercentOff(listPrice: number, percent: number): number {
  return Math.round((listPrice * (100 - percent)) / 100);
}
