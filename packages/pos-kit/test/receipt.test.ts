import { describe, expect, it } from 'vitest';
import { renderReceipt, toBase64, toEscPos, type ReceiptData } from '../src';

const base: ReceiptData = {
  shopName: 'Al Madina General Store',
  address: 'Shop 4, Gulshan Block 7',
  phone: '0300-1234567',
  clientId: 'phone-1',
  soldAt: '2026-11-11T14:05:00Z',
  cashier: 'Ali',
  lines: [
    { name: 'Tapal Danedar 100gm', quantity: 2, unitPrice: 15000, net: 30000 },
    { name: 'Sugar 1kg', quantity: 1.5, unitPrice: 14000, net: 21000 },
  ],
  subtotal: 51000,
  discountTotal: 1000,
  netTotal: 50000,
  payments: [{ method: 'CASH', amount: 50000 }],
  credit: 0,
};

describe('renderReceipt', () => {
  it('shows the cash handed over and the change given back', () => {
    const text = renderReceipt({ ...base, tendered: 100000, change: 50000 }, { width: 32 }).join('\n');
    expect(text).toMatch(/Cash diye\s+1,000/);
    expect(text).toMatch(/Wapis\s+500/);
  });

  it('prints no tendered or change lines when the customer paid exactly', () => {
    const text = renderReceipt(base, { width: 32 }).join('\n');
    expect(text).not.toContain('Cash diye');
    expect(text).not.toContain('Wapis');
  });

  it('fits every line in the paper width', () => {
    for (const width of [32, 42, 48]) {
      const lines = renderReceipt({ ...base, customerName: 'Kamran Traders and Sons Private Limited', credit: 10000, payments: [{ method: 'EASYPAISA', amount: 40000 }], udhaarAfter: 123456 }, { width });
      expect(Math.max(...lines.map((l) => l.length))).toBeLessThanOrEqual(width);
    }
  });

  it('has the shop on top and the totals at the bottom', () => {
    const text = renderReceipt(base, { width: 32 }).join('\n');
    expect(text).toContain('Al Madina General Store');
    expect(text).toContain('Shop 4, Gulshan Block 7');
    expect(text).toContain('Tapal Danedar 100gm');
    expect(text).toMatch(/2 x 150\s+300/);
    expect(text).toMatch(/1\.5 x 140\s+210/);
    expect(text).toMatch(/Subtotal\s+510/);
    expect(text).toMatch(/Discount\s+-10/);
    expect(text).toMatch(/TOTAL\s+Rs\. 500/);
    expect(text).toMatch(/Cash\s+500/);
  });

  it('wraps a long item name instead of cutting it off or breaking the columns', () => {
    const lines = renderReceipt({ ...base, lines: [{ name: 'Shezan Mango Fruit Drink Tetra Pack 1 Litre Family Size', quantity: 1, unitPrice: 25000, net: 25000 }] }, { width: 32 });
    expect(lines.join(' ')).toContain('Shezan Mango Fruit Drink');
    expect(lines.join(' ')).toContain('Family Size');
    expect(lines.every((l) => l.length <= 32)).toBe(true);
  });

  it('shows the date and time in Pakistan time', () => {
    const text = renderReceipt(base, { width: 32 }).join('\n');
    expect(text).toContain('11-Nov-2026');
    expect(text).toContain('7:05 PM');
  });

  it('a bill that is not on the server yet says so instead of showing a receipt number', () => {
    expect(renderReceipt(base, { width: 32 }).join('\n')).toContain('Slip: phone-1');
    expect(renderReceipt({ ...base, receiptNo: '000042' }, { width: 32 }).join('\n')).toContain('Bill # 000042');
  });

  it('udhaar bills show what was credited and the new balance', () => {
    const text = renderReceipt({ ...base, customerName: 'Kamran', credit: 20000, payments: [{ method: 'CASH', amount: 30000 }], udhaarAfter: 70000 }, { width: 32 }).join('\n');
    expect(text).toContain('Customer: Kamran');
    expect(text).toMatch(/Udhaar\s+200/);
    expect(text).toMatch(/Total udhaar\s+700/);
  });

  it('prints the footer and handles non-ASCII safely', () => {
    const text = renderReceipt({ ...base, shopName: 'Al Madina — Store ✓', footer: 'Shukriya!' }, { width: 32 }).join('\n');
    expect(text).toContain('Shukriya!');
    // eslint-disable-next-line no-control-regex
    expect(/^[\x20-\x7e\n]*$/.test(text)).toBe(true);
  });

  it('shows points spent and points earned when a bill redeemed loyalty points', () => {
    const text = renderReceipt({ ...base, customerName: 'Kamran', loyaltyRedeemed: 100, loyaltyRedeemedAmount: 10000, loyaltyEarned: 119 }, { width: 32 }).join('\n');
    expect(text).toMatch(/Points used \(100\)\s+-100/);
    expect(text).toMatch(/Points earned\s+\+119/);
  });

  it('prints neither loyalty line on an ordinary bill (nothing redeemed or earned)', () => {
    const text = renderReceipt(base, { width: 32 }).join('\n');
    expect(text).not.toContain('Points used');
    expect(text).not.toContain('Points earned');
  });

  it('rounds paisa properly (Rs. 12.50)', () => {
    const text = renderReceipt({ ...base, lines: [{ name: 'X', quantity: 1, unitPrice: 1250, net: 1250 }], subtotal: 1250, discountTotal: 0, netTotal: 1250, payments: [{ method: 'CASH', amount: 1250 }] }, { width: 32 }).join('\n');
    expect(text).toMatch(/1 x 12\.50\s+12\.50/);
  });
});

describe('toEscPos', () => {
  const bytes = toEscPos(['HELLO', 'World'], { cut: true });
  it('starts with a printer reset and has the text with line feeds', () => {
    expect([...bytes.slice(0, 2)]).toEqual([0x1b, 0x40]);
    expect(new TextDecoder().decode(bytes)).toContain('HELLO\nWorld\n');
  });
  it('ends with feed and a partial cut', () => {
    expect([...bytes.slice(-4)]).toEqual([0x1d, 0x56, 0x42, 0x00]);
  });
  it('without cut there is no cut command', () => {
    const b = toEscPos(['A'], { cut: false });
    expect([...b].join(',')).not.toContain('29,86');
  });
  it('turns anything non-ASCII into a plain character so the printer never prints garbage', () => {
    expect([...toEscPos(['Rs ₨ é'], { cut: false })].every((x) => x < 0x80)).toBe(true);
  });
});

describe('toBase64', () => {
  const bytes = (s: string) => Uint8Array.from([...s].map((c) => c.charCodeAt(0)));

  it('matches the textbook examples (RFC 4648), including padding', () => {
    expect(toBase64(bytes(''))).toBe('');
    expect(toBase64(bytes('M'))).toBe('TQ==');
    expect(toBase64(bytes('Ma'))).toBe('TWE=');
    expect(toBase64(bytes('Man'))).toBe('TWFu');
    expect(toBase64(bytes('light work.'))).toBe('bGlnaHQgd29yay4=');
  });

  it('round-trips the full byte range 0-255, not just ASCII', () => {
    const all = Uint8Array.from({ length: 256 }, (_, i) => i);
    const encoded = toBase64(all);
    expect(encoded).toMatch(/^[A-Za-z0-9+/]*={0,2}$/);
    const decoded = Buffer.from(encoded, 'base64');
    expect([...decoded]).toEqual([...all]);
  });
});
