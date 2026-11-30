import { translate, type Dictionary, type Lang } from '@retail-pos/core';

/** Plain-language messages, in both languages, for the codes the logic returns. */
export const MESSAGES: Dictionary = {
  EMPTY_CART: { ur: 'Cart khali hai.', en: 'Cart is empty.' },
  PRODUCT_NOT_FOUND: { ur: 'Ye item phone mein nahi mila. Sync kar ke dobara dekhein.', en: 'This item was not found on the phone. Sync and check again.' },
  QUANTITY_INVALID: { ur: 'Quantity sahi nahi.', en: 'Quantity is not valid.' },
  PAYMENT_MISMATCH: { ur: 'Payment aur bill ka total barabar nahi.', en: 'Payment and the bill total do not match.' },
  PAYMENT_INVALID: { ur: 'Payment ki raqam sahi nahi.', en: 'Payment amount is not valid.' },
  CUSTOMER_REQUIRED: { ur: 'Udhaar ke liye customer chunein.', en: 'Choose a customer for credit.' },
  CUSTOMER_NOT_FOUND: { ur: 'Customer nahi mila.', en: 'Customer not found.' },
  CREDIT_LIMIT_EXCEEDED: { ur: 'Customer ki udhaar limit poori ho jayegi.', en: "The customer's credit limit would be used up." },
  REDEEM_OFFLINE: { ur: 'Points offline istemal nahi ho sakte.', en: 'Points cannot be redeemed offline.' },
  AMOUNT_INVALID: { ur: 'Raqam sahi nahi.', en: 'Amount is not valid.' },
  PAYMENT_EXCEEDS_UDHAAR: { ur: 'Ye raqam customer ke udhaar se zyada hai.', en: "This amount is more than the customer's credit." },
  OVERPAID: { ur: 'Card/wallet se bill se zyada raqam nahi le sakte.', en: 'Card/wallet cannot take more than the bill amount.' },
  DISCOUNT_LIMIT_EXCEEDED: { ur: 'Aap ki discount limit se zyada hai.', en: 'This is more than your discount limit.' },
  DUPLICATE_CLIENT_ID: { ur: 'Ye bill pehle se majood hai.', en: 'This bill already exists.' },
  INVALID_CREDENTIALS: { ur: 'Login ya password ghalat hai.', en: 'Login or password is wrong.' },
  ACCOUNT_LOCKED: { ur: 'Account kuch der ke liye lock hai. Baad mein koshish karein.', en: 'Account is locked for a while. Try again later.' },
  TOO_MANY_ATTEMPTS: { ur: 'Bohat zyada koshishein ho gayi hain. Thori der baad dobara koshish karein.', en: 'Too many attempts. Please try again in a few minutes.' },
  NETWORK: { ur: 'Internet nahi hai.', en: 'No internet.' },
  SERVER: { ur: 'Server ka masla hai. Thori der baad koshish karein.', en: 'There is a server problem. Try again in a bit.' },
  VALIDATION_FAILED: { ur: 'Sab khane sahi se bharein.', en: 'Please fill in all fields correctly.' },
  BRANCH_MISMATCH: { ur: 'Phone mein kisi aur dukaan ke bills baqi hain. Pehle unhein sync karein.', en: 'Bills from another shop are still on this phone. Sync them first.' },
  PURCHASE_LIMIT_EXCEEDED: { ur: 'Customer ki khareed ki had poori ho gayi.', en: "The customer's purchase limit has been reached." },
  FORBIDDEN: { ur: 'Is kaam ki ijazat nahi.', en: 'You are not allowed to do this.' },
  SALE_NOT_SYNCED: { ur: 'Is return ka asli bill server par nahi pohancha.', en: "This return's original bill has not reached the server." },
  PRICE_ABOVE_LIST: { ur: 'Rate shelf ki qeemat se zyada nahi ho sakta.', en: 'Rate cannot be more than the shelf price.' },
  PRICE_INVALID: { ur: 'Rate sahi nahi.', en: 'Rate is not valid.' },
  BARCODE_INVALID: { ur: 'Barcode sirf 6 se 14 ankon ka number hona chahiye (ya khali chhodein).', en: 'Barcode must be 6 to 14 digits (or leave it blank).' },
  BARCODE_TAKEN: { ur: 'Ye barcode kisi aur item par laga hua hai.', en: 'This barcode is already used on another item.' },
  NEEDS_INTERNET: { ur: 'Ye kaam karne ke liye internet chahiye. Internet aane par dobara koshish karein.', en: 'This needs internet. Try again once you have it.' },
  PHONE_TAKEN: { ur: 'Ye phone number kisi aur customer par laga hua hai.', en: 'This phone number is already used by another customer.' },
  CAMERA_DENIED: { ur: 'Camera ki ijazat nahi mili. Phone ki settings mein Retail POS ko camera allow karein, ya Gallery se chunein.', en: 'Camera permission was not given. Allow it for Retail POS in phone settings, or pick from Gallery.' },
  NOT_ALLOWED: { ur: 'Is kaam ki ijazat nahi. Owner ya manager se karwayein.', en: 'You are not allowed to do this. Ask the owner or manager.' },
  NOTHING_TO_RETURN: { ur: 'Kam az kam ek cheez ki wapsi likhein.', en: 'Enter at least one item to return.' },
  RETURN_EXCEEDS_SOLD: { ur: 'Itna maal wapis nahi ho sakta (ya pehle hi wapis ho chuka). Bill dobara kholein.', en: 'That much cannot be returned (or it was already returned). Reopen the bill.' },
  NOT_FOUND: { ur: 'Ye bill nahi mila.', en: 'This bill was not found.' },
  UNKNOWN: { ur: 'Kuch ghalat ho gaya. Dobara koshish karein.', en: 'Something went wrong. Try again.' },
  RETURN_TOO_MANY: { ur: 'Itni quantity wapis nahi ho sakti.', en: 'That much quantity cannot be returned.' },
  RETURN_EXCEEDS_BOUGHT: { ur: 'Itna maal wapis nahi ho sakta (ya pehle hi wapis ho chuka). Purchase dobara kholein.', en: 'That much cannot be returned (or it was already returned). Reopen the purchase.' },
  INSUFFICIENT_STOCK: { ur: 'Itna maal shelf par nahi hai, wapis nahi kiya ja sakta.', en: 'That much stock is not on the shelf, so it cannot be returned.' },
  DAY_ALREADY_CLOSED: { ur: 'Yeh din pehle hi close ho chuka hai.', en: 'This day has already been closed.' },
};

export function say(code: string, lang: Lang): string {
  return code in MESSAGES ? translate(MESSAGES, lang, code) : (lang === 'en' ? `Problem: ${code}` : `Masla: ${code}`);
}

export function errorCode(e: unknown): string {
  if (e && typeof e === 'object' && 'code' in e && typeof (e as { code: unknown }).code === 'string') return (e as { code: string }).code;
  if (e instanceof Error) return e.message.split(':')[0] ?? e.message;
  return 'UNKNOWN';
}
