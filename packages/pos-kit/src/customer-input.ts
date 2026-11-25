/**
 * What the "new customer" form starts with when the cashier searched first and found nobody:
 * numbers go to the phone box, words to the name box.
 */
export function customerPrefill(searched: string): { name: string; phone: string } {
  const text = searched.trim();
  if (/^[+0-9\s\-().]+$/.test(text) && text.replace(/[^0-9]/g, '').length >= 7) return { name: '', phone: text };
  return { name: text, phone: '' };
}
