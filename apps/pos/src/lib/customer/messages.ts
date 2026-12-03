import { translate, type Dictionary, type Lang } from '@retail-pos/core';

/** Plain-language messages, in both languages, for the codes the server (or this app) returns. */
export const MESSAGES: Dictionary = {
  VALIDATION_FAILED: { ur: 'Sab khane sahi se bharein.', en: 'Please fill in all fields correctly.' },
  PHONE_TAKEN: { ur: 'Ye phone number pehle se register hai. Login kar lein.', en: 'This phone number is already registered. Please log in.' },
  BRANCH_NOT_FOUND: { ur: 'Dukaan ka code ghalat hai. Dukaandar se sahi code lein.', en: 'That shop code is wrong. Please check it with the shop.' },
  INVALID_CREDENTIALS: { ur: 'Phone ya password ghalat hai.', en: 'Phone or password is wrong.' },
  ACCOUNT_LOCKED: { ur: 'Bohat se ghalat koshishon ki wajah se account 15 minute ke liye lock hai.', en: 'Too many wrong attempts -- this account is locked for 15 minutes.' },
  TOO_MANY_ATTEMPTS: { ur: 'Bohat zyada koshishein ho gayi hain. Thori der baad dobara koshish karein.', en: 'Too many attempts. Please try again in a few minutes.' },
  PRODUCT_NOT_FOUND: { ur: 'Ye item ab dastiyab nahi.', en: 'This item is no longer available.' },
  CUSTOMER_NOT_FOUND: { ur: 'Account nahi mila. Dobara login karein.', en: 'Account not found. Please log in again.' },
  PURCHASE_LIMIT_EXCEEDED: { ur: 'Is item ki khareed ki had poori ho gayi.', en: "You've reached the purchase limit for this item." },
  NOT_FOUND: { ur: 'Ye order nahi mila.', en: 'This order was not found.' },
  TRANSITION_INVALID: { ur: 'Is order ko ab cancel nahi kiya ja sakta.', en: 'This order can no longer be cancelled.' },
  UNAUTHORIZED: { ur: 'Dobara login karein.', en: 'Please log in again.' },
  NETWORK: { ur: 'Internet nahi hai.', en: 'No internet.' },
  SERVER: { ur: 'Server ka masla hai. Thori der baad koshish karein.', en: 'There is a server problem. Try again in a bit.' },
  EMPTY_ORDER: { ur: 'Cart khali hai.', en: 'Your cart is empty.' },
  UNKNOWN: { ur: 'Kuch ghalat ho gaya. Dobara koshish karein.', en: 'Something went wrong. Try again.' },
};

export function say(code: string, lang: Lang): string {
  return code in MESSAGES ? translate(MESSAGES, lang, code) : (lang === 'en' ? `Problem: ${code}` : `Masla: ${code}`);
}

export function errorCode(e: unknown): string {
  if (e && typeof e === 'object' && 'code' in e && typeof (e as { code: unknown }).code === 'string') return (e as { code: string }).code;
  if (e instanceof Error) return e.message.split(':')[0] ?? e.message;
  return 'UNKNOWN';
}
