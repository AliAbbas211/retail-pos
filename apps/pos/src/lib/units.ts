const LABEL: Record<string, string> = { PIECE: 'pcs', KG: 'kg', GRAM: 'g', LITRE: 'L', METRE: 'm', DOZEN: 'dozen', PACK: 'pack', CARTON: 'carton' };
/** Short unit name for the screen ("pcs" instead of "PIECE"). */
export const unitLabel = (unit: string): string => LABEL[unit] ?? unit.toLowerCase();
