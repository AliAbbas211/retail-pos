import { formatRs, type Paisa } from '@retail-pos/core';
import type { PaymentMethod } from '@retail-pos/sync-client';

export interface ReceiptLine {
  name: string;
  quantity: number;
  unitPrice: Paisa;
  net: Paisa;
}

export interface ReceiptData {
  shopName: string;
  address?: string;
  phone?: string;
  /** The server's bill number, once the bill has reached the server. */
  receiptNo?: string;
  /** The phone's own id for the bill (printed when there is no receiptNo yet). */
  clientId: string;
  soldAt: string;
  cashier: string;
  customerName?: string;
  customerPhone?: string;
  lines: ReceiptLine[];
  subtotal: Paisa;
  discountTotal: Paisa;
  netTotal: Paisa;
  payments: Array<{ method: PaymentMethod; amount: Paisa }>;
  credit: Paisa;
  /** Cash the customer handed over, printed only when change was given back. */
  tendered?: Paisa;
  change?: Paisa;
  /** The customer's udhaar after this bill, when known. */
  udhaarAfter?: Paisa;
  /** Loyalty points spent on this bill, and the rupee value they covered. */
  loyaltyRedeemed?: number;
  loyaltyRedeemedAmount?: Paisa;
  /** Loyalty points earned on this bill (online sales only — offline bills earn once they sync). */
  loyaltyEarned?: number;
  footer?: string;
}

const METHOD_LABEL: Record<PaymentMethod, string> = {
  CASH: 'Cash',
  CARD: 'Card',
  EASYPAISA: 'Easypaisa',
  JAZZCASH: 'JazzCash',
  BANK_TRANSFER: 'Bank transfer',
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const PKT_OFFSET_MS = 5 * 3600_000;

/** Thermal printers print plain ASCII only: accents are dropped, anything else becomes "?". */
export function toAscii(text: string): string {
  return text
    .replace(/[–—−]/g, '-')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\x20-\x7e]/g, '?');
}

/** Whole rupees show no decimals ("150"), paisa show two ("12.50"). */
function num(paisa: Paisa): string {
  return formatRs(paisa).replace('Rs. ', '');
}

function qty(q: number): string {
  return String(Math.round(q * 1000) / 1000);
}

function pktDateTime(iso: string): string {
  const d = new Date(new Date(iso).getTime() + PKT_OFFSET_MS);
  const h = d.getUTCHours();
  const h12 = h % 12 === 0 ? 12 : h % 12;
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${String(d.getUTCDate()).padStart(2, '0')}-${MONTHS[d.getUTCMonth()]}-${d.getUTCFullYear()} ${h12}:${mm} ${h < 12 ? 'AM' : 'PM'}`;
}

function wrap(text: string, width: number): string[] {
  const out: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    let w = word;
    while (w.length > width) {
      if (line) {
        out.push(line);
        line = '';
      }
      out.push(w.slice(0, width));
      w = w.slice(width);
    }
    if (!line) line = w;
    else if (line.length + 1 + w.length <= width) line += ` ${w}`;
    else {
      out.push(line);
      line = w;
    }
  }
  if (line) out.push(line);
  return out;
}

const center = (text: string, width: number) => text.padStart(Math.floor((width + text.length) / 2)).slice(0, width);

/** Text lines for a 32 (58 mm), 42 or 48 (80 mm) character wide thermal printer. */
export function renderReceipt(data: ReceiptData, opts: { width?: number } = {}): string[] {
  const width = opts.width ?? 32;
  const out: string[] = [];
  const rule = '-'.repeat(width);
  const row = (left: string, right: string) => {
    const room = width - right.length - 1;
    return `${left.length > room ? left.slice(0, Math.max(0, room)) : left}`.padEnd(Math.max(0, width - right.length)) + right;
  };
  const text = (s: string) => toAscii(s);

  for (const l of wrap(text(data.shopName), width)) out.push(center(l, width));
  if (data.address) for (const l of wrap(text(data.address), width)) out.push(center(l, width));
  if (data.phone) out.push(center(text(data.phone), width));
  out.push(rule);
  out.push(data.receiptNo ? `Bill # ${data.receiptNo}` : `Slip: ${data.clientId.slice(-8)}`);
  out.push(pktDateTime(data.soldAt));
  out.push(text(`Cashier: ${data.cashier}`).slice(0, width));
  if (data.customerName) out.push(text(`Customer: ${data.customerName}`).slice(0, width));
  out.push(rule);

  for (const line of data.lines) {
    for (const l of wrap(text(line.name), width)) out.push(l);
    out.push(row(`  ${qty(line.quantity)} x ${num(line.unitPrice)}`, num(line.net)));
  }
  out.push(rule);

  out.push(row('Subtotal', num(data.subtotal)));
  if (data.discountTotal > 0) out.push(row('Discount', `-${num(data.discountTotal)}`));
  out.push(row('TOTAL', formatRs(data.netTotal)));
  out.push(rule);
  for (const p of data.payments) out.push(row(METHOD_LABEL[p.method] ?? p.method, num(p.amount)));
  if (data.tendered !== undefined && data.change) {
    out.push(row('Cash diye', num(data.tendered)));
    out.push(row('Wapis', num(data.change)));
  }
  if (data.credit > 0) out.push(row('Udhaar', num(data.credit)));
  if (data.udhaarAfter !== undefined && data.customerName) out.push(row('Total udhaar', num(data.udhaarAfter)));
  if (data.loyaltyRedeemed) out.push(row(`Points used (${data.loyaltyRedeemed})`, `-${num(data.loyaltyRedeemedAmount ?? 0)}`));
  if (data.loyaltyEarned) out.push(row('Points earned', `+${data.loyaltyEarned}`));
  if (data.footer) {
    out.push(rule);
    for (const l of wrap(text(data.footer), width)) out.push(center(l, width));
  }
  return out;
}

/** The bytes to send to an ESC/POS printer (Bluetooth or USB): reset, the text, a few blank lines, optionally a partial cut. */
export function toEscPos(lines: string[], opts: { cut?: boolean } = {}): Uint8Array {
  const bytes: number[] = [0x1b, 0x40];
  for (const line of lines) {
    for (const ch of toAscii(line)) bytes.push(ch.charCodeAt(0));
    bytes.push(0x0a);
  }
  bytes.push(0x0a, 0x0a, 0x0a);
  if (opts.cut !== false) bytes.push(0x1d, 0x56, 0x42, 0x00);
  return Uint8Array.from(bytes);
}

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/**
 * Plain RFC 4648 base64, with no dependency on `Buffer`/`btoa` (neither is reliably available in React Native),
 * so the phone can hand raw ESC/POS bytes to a Bluetooth print app (e.g. the `rawbt:base64,...` link) on its own.
 */
export function toBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const b1 = bytes[i + 1];
    const b2 = bytes[i + 2];
    const chunk = (b0 << 16) | ((b1 ?? 0) << 8) | (b2 ?? 0);
    out += BASE64_ALPHABET[(chunk >> 18) & 0x3f];
    out += BASE64_ALPHABET[(chunk >> 12) & 0x3f];
    out += b1 === undefined ? '=' : BASE64_ALPHABET[(chunk >> 6) & 0x3f];
    out += b2 === undefined ? '=' : BASE64_ALPHABET[chunk & 0x3f];
  }
  return out;
}
