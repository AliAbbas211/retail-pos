import { beforeEach, describe, expect, it } from 'vitest';
import { Cashbook, CashbookError, TransportError, type Requester } from '../src';

interface Sent {
  method: string;
  path: string;
  body?: unknown;
}

let sent: Sent[];
let reply: (s: Sent) => unknown;
let cashbook: Cashbook;

const requester: Requester = {
  async request(method, path, body) {
    const s = { method, path, body };
    sent.push(s);
    return reply(s);
  },
};

const entryRecord = { id: 'e1', clientId: 'c1', kind: 'CASH_IN', amount: 50000, method: 'CASH', userId: 'u1', createdAt: '2026-11-21T09:00:00.000Z' };
const summaryBody = {
  date: '2026-11-21',
  byMethod: { CASH: { in: 50000, out: 0, net: 50000 }, CARD: { in: 0, out: 0, net: 0 }, EASYPAISA: { in: 0, out: 0, net: 0 }, JAZZCASH: { in: 0, out: 0, net: 0 }, BANK_TRANSFER: { in: 0, out: 0, net: 0 } },
  totals: { sales: 0, saleRefunds: 0, customerPayments: 0, supplierPayments: 0, supplierRefunds: 0, expenses: 0, ownerIn: 50000, ownerOut: 0 },
  openingCash: 0,
  cashIn: 50000,
  cashOut: 0,
  expectedCash: 50000,
};
const closingRecord = { id: 'cl1', clientId: 'c2', businessDate: '2026-11-21', openingCash: 0, expectedCash: 50000, countedCash: 50000, variance: 0, status: 'BALANCED', userId: 'u1', closedAt: '2026-11-21T20:00:00.000Z', summary: summaryBody };

beforeEach(() => {
  sent = [];
  reply = () => undefined;
  cashbook = new Cashbook(requester);
});

describe('Cashbook.entries', () => {
  it('asks the day\'s entries, today by default', async () => {
    reply = () => [entryRecord];
    expect(await cashbook.entries()).toEqual([entryRecord]);
    expect(sent).toEqual([{ method: 'GET', path: '/cashbook/entries', body: undefined }]);
  });

  it('passes a given date', async () => {
    await cashbook.entries('2026-11-20');
    expect(sent).toEqual([{ method: 'GET', path: '/cashbook/entries?date=2026-11-20', body: undefined }]);
  });
});

describe('Cashbook.summary', () => {
  it('asks for the day in numbers, today by default', async () => {
    reply = () => summaryBody;
    expect(await cashbook.summary()).toEqual(summaryBody);
    expect(sent).toEqual([{ method: 'GET', path: '/cashbook/summary', body: undefined }]);
  });

  it('passes a given date', async () => {
    await cashbook.summary('2026-11-20');
    expect(sent).toEqual([{ method: 'GET', path: '/cashbook/summary?date=2026-11-20', body: undefined }]);
  });
});

describe('Cashbook.addEntry', () => {
  it('sends the owner putting cash in, trimming a note', async () => {
    reply = () => entryRecord;
    const r = await cashbook.addEntry({ clientId: 'c1', kind: 'CASH_IN', amount: 50000, note: '  opening float  ' });
    expect(r).toEqual(entryRecord);
    expect(sent).toEqual([{ method: 'POST', path: '/cashbook/entries', body: { clientId: 'c1', kind: 'CASH_IN', amount: 50000, note: 'opening float' } }]);
  });

  it('leaves out an empty note', async () => {
    await cashbook.addEntry({ clientId: 'c1', kind: 'CASH_OUT', amount: 1000 });
    expect(sent).toEqual([{ method: 'POST', path: '/cashbook/entries', body: { clientId: 'c1', kind: 'CASH_OUT', amount: 1000 } }]);
  });

  it('refuses a missing clientId without asking the server', async () => {
    await expect(cashbook.addEntry({ clientId: '', kind: 'CASH_IN', amount: 1000 })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(sent).toEqual([]);
  });

  it('refuses a zero or non-integer amount without asking the server', async () => {
    await expect(cashbook.addEntry({ clientId: 'c1', kind: 'CASH_IN', amount: 0 })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(cashbook.addEntry({ clientId: 'c1', kind: 'CASH_IN', amount: 12.5 })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(sent).toEqual([]);
  });
});

describe('Cashbook.close', () => {
  it('sends the counted cash and an optional date/note', async () => {
    reply = () => closingRecord;
    const r = await cashbook.close({ clientId: 'c2', date: '2026-11-21', countedCash: 50000, note: '  all good  ' });
    expect(r).toEqual(closingRecord);
    expect(sent).toEqual([{ method: 'POST', path: '/cashbook/closings', body: { clientId: 'c2', date: '2026-11-21', countedCash: 50000, note: 'all good' } }]);
  });

  it('leaves out the date and note when not given', async () => {
    await cashbook.close({ clientId: 'c2', countedCash: 0 });
    expect(sent).toEqual([{ method: 'POST', path: '/cashbook/closings', body: { clientId: 'c2', countedCash: 0 } }]);
  });

  it('refuses a missing clientId or a bad countedCash without asking the server', async () => {
    await expect(cashbook.close({ clientId: '', countedCash: 1000 })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(cashbook.close({ clientId: 'c2', countedCash: -1 })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(sent).toEqual([]);
  });

  it('passes on DAY_ALREADY_CLOSED from the server', async () => {
    reply = () => {
      throw new TransportError('BAD_REQUEST', 'DAY_ALREADY_CLOSED', 409);
    };
    await expect(cashbook.close({ clientId: 'c2', countedCash: 1000 })).rejects.toMatchObject({ code: 'DAY_ALREADY_CLOSED' });
  });
});

describe('Cashbook.closings', () => {
  it('asks the server for every closing', async () => {
    reply = () => [closingRecord];
    expect(await cashbook.closings()).toEqual([closingRecord]);
    expect(sent).toEqual([{ method: 'GET', path: '/cashbook/closings', body: undefined }]);
  });
});

describe('errors', () => {
  it('says it needs the internet, offline', async () => {
    reply = () => {
      throw new TransportError('NETWORK', 'NETWORK');
    };
    await expect(cashbook.summary()).rejects.toMatchObject({ code: 'NEEDS_INTERNET' });
  });

  it('says not allowed for a cashier (403)', async () => {
    reply = () => {
      throw new TransportError('AUTH', 'AUTH', 403);
    };
    await expect(cashbook.entries()).rejects.toMatchObject({ code: 'NOT_ALLOWED' });
  });

  it('maps anything else from the server to UNKNOWN', async () => {
    reply = () => {
      throw new TransportError('SERVER', 'SERVER', 500);
    };
    const err = await cashbook.closings().catch((e) => e);
    expect(err).toBeInstanceOf(CashbookError);
    expect(err).toMatchObject({ code: 'UNKNOWN' });
  });
});
