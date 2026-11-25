import { beforeEach, describe, expect, it } from 'vitest';
import { Reports, ReportsError, TransportError, type Requester } from '../src';

interface Sent {
  method: string;
  path: string;
}

let sent: Sent[];
let reply: (s: Sent) => unknown;
let reports: Reports;

const requester: Requester = {
  async request(method, path) {
    const s = { method, path };
    sent.push(s);
    return reply(s);
  },
};

const salesReportBody = { from: '2026-11-01', to: '2026-11-07', days: [], totals: { bills: 3, returns: 0, grossSales: 10000, discounts: 0, refunds: 0, netSales: 10000, cost: 7000, profit: 3000, averageBill: 3333 } };

beforeEach(() => {
  sent = [];
  reply = (s) => {
    if (s.path.startsWith('/reports/sales')) return salesReportBody;
    if (s.path.startsWith('/reports/top-products')) return { from: '2026-11-01', to: '2026-11-07', by: 'revenue', limit: 10, items: [] };
    if (s.path === '/reports/stock-value') return { products: 5, inStock: 4, outOfStock: 1, units: 120, costValue: 50000, retailValue: 70000, potentialProfit: 20000 };
    if (s.path === '/reports/udhaar') return { count: 1, total: 30000, items: [{ customerId: 'c1', name: 'Kamran', balance: 30000 }] };
    if (s.path === '/reports/payables') return { count: 0, total: 0, items: [] };
    return undefined;
  };
  reports = new Reports(requester);
});

describe('Reports.today', () => {
  it('asks for a one-day sales report for today, in the shop\'s own date', async () => {
    await reports.today('2026-11-13');
    expect(sent).toEqual([{ method: 'GET', path: '/reports/sales?from=2026-11-13&to=2026-11-13' }]);
  });

  it('hands back exactly what the server said', async () => {
    const r = await reports.today('2026-11-13');
    expect(r).toEqual(salesReportBody);
  });
});

describe('Reports.salesReport', () => {
  it('asks for a range, both ends', async () => {
    await reports.salesReport({ from: '2026-11-01', to: '2026-11-07' });
    expect(sent).toEqual([{ method: 'GET', path: '/reports/sales?from=2026-11-01&to=2026-11-07' }]);
  });

  it('leaves out an end that was not given', async () => {
    await reports.salesReport({});
    expect(sent).toEqual([{ method: 'GET', path: '/reports/sales' }]);
  });
});

describe('Reports.topProducts', () => {
  it('passes the range, how to rank and the limit', async () => {
    await reports.topProducts({ from: '2026-11-01', to: '2026-11-07', by: 'profit', limit: 5 });
    expect(sent).toEqual([{ method: 'GET', path: '/reports/top-products?from=2026-11-01&to=2026-11-07&by=profit&limit=5' }]);
  });

  it('asks with no options at all when none are given', async () => {
    await reports.topProducts();
    expect(sent).toEqual([{ method: 'GET', path: '/reports/top-products' }]);
  });
});

describe('Reports.stockValue, udhaar, payables', () => {
  it('each ask their own path and hand back the server\'s answer', async () => {
    expect(await reports.stockValue()).toMatchObject({ products: 5, costValue: 50000 });
    expect(await reports.udhaar()).toMatchObject({ count: 1, total: 30000 });
    expect(await reports.payables()).toMatchObject({ count: 0, total: 0 });
    expect(sent.map((s) => s.path)).toEqual(['/reports/stock-value', '/reports/udhaar', '/reports/payables']);
  });
});

describe('errors', () => {
  it('says it needs the internet, offline', async () => {
    reply = () => {
      throw new TransportError('NETWORK', 'NETWORK');
    };
    await expect(reports.today('2026-11-13')).rejects.toMatchObject({ code: 'NEEDS_INTERNET' });
  });

  it('says not allowed for a cashier (403)', async () => {
    reply = () => {
      throw new TransportError('AUTH', 'AUTH', 403);
    };
    await expect(reports.stockValue()).rejects.toMatchObject({ code: 'NOT_ALLOWED' });
  });

  it('passes on a bad range from the server, and maps anything else to UNKNOWN', async () => {
    reply = () => {
      throw new TransportError('BAD_REQUEST', 'VALIDATION_FAILED', 400);
    };
    const err = await reports.salesReport({ from: '2026-11-07', to: '2026-11-01' }).catch((e) => e);
    expect(err).toBeInstanceOf(ReportsError);
    expect(err.code).toBe('VALIDATION_FAILED');
    reply = () => {
      throw new TransportError('SERVER', 'SERVER', 500);
    };
    await expect(reports.stockValue()).rejects.toMatchObject({ code: 'UNKNOWN' });
  });
});
