import { beforeEach, describe, expect, it } from 'vitest';
import { Customers, TransportError, type Requester } from '../src';

interface Sent {
  method: string;
  path: string;
  body?: unknown;
}

let sent: Sent[];
let reply: (s: Sent) => unknown;
let customers: Customers;

const requester: Requester = {
  async request(method, path, body) {
    const s = { method, path, body };
    sent.push(s);
    return reply(s);
  },
};

const ledgerEntry = { id: 'e1', type: 'SALE' as const, amount: 50000, saleId: 'sale1', createdAt: '2026-11-01T00:00:00.000Z', balance: 50000 };

beforeEach(() => {
  sent = [];
  reply = () => undefined;
  customers = new Customers(requester);
});

describe('Customers.ledger', () => {
  it('gets the running-balance statement, oldest first', async () => {
    reply = () => [ledgerEntry, { id: 'e2', type: 'PAYMENT', amount: -20000, method: 'CASH', createdAt: '2026-11-02T00:00:00.000Z', balance: 30000 }];
    expect(await customers.ledger('c1')).toEqual([ledgerEntry, { id: 'e2', type: 'PAYMENT', amount: -20000, method: 'CASH', createdAt: '2026-11-02T00:00:00.000Z', balance: 30000 }]);
    expect(sent).toEqual([{ method: 'GET', path: '/customers/c1/ledger', body: undefined }]);
  });

  it('encodes the customer id in the path', async () => {
    reply = () => [];
    await customers.ledger('c/1');
    expect(sent).toEqual([{ method: 'GET', path: '/customers/c%2F1/ledger', body: undefined }]);
  });

  it('is NOT_FOUND for an unknown customer', async () => {
    reply = () => {
      throw new TransportError('BAD_REQUEST', 'NOT_FOUND', 404);
    };
    await expect(customers.ledger('nope')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('is NOT_ALLOWED when the server refuses with a 403', async () => {
    reply = () => {
      throw new TransportError('AUTH', 'AUTH', 403);
    };
    await expect(customers.ledger('c1')).rejects.toMatchObject({ code: 'NOT_ALLOWED' });
  });

  it('is NEEDS_INTERNET when the request cannot reach the server', async () => {
    reply = () => {
      throw new TransportError('NETWORK', 'TIMEOUT');
    };
    await expect(customers.ledger('c1')).rejects.toMatchObject({ code: 'NEEDS_INTERNET' });
  });

  it('is UNKNOWN for a server error or any other bad-request reason', async () => {
    reply = () => {
      throw new TransportError('SERVER', 'SERVER', 500);
    };
    await expect(customers.ledger('c1')).rejects.toMatchObject({ code: 'UNKNOWN' });

    reply = () => {
      throw new TransportError('BAD_REQUEST', 'SOMETHING_ELSE', 400);
    };
    await expect(customers.ledger('c1')).rejects.toMatchObject({ code: 'UNKNOWN' });
  });

  it('passes through an error that is not a TransportError', async () => {
    reply = () => {
      throw new Error('boom');
    };
    await expect(customers.ledger('c1')).rejects.toThrow('boom');
  });
});
