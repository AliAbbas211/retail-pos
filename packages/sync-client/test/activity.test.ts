import { beforeEach, describe, expect, it } from 'vitest';
import { ActivityLog, TransportError, type Requester } from '../src';

interface Sent {
  method: string;
  path: string;
}

let sent: Sent[];
let reply: (s: Sent) => unknown;
let activity: ActivityLog;

const requester: Requester = {
  async request(method, path) {
    const s = { method, path };
    sent.push(s);
    return reply(s);
  },
};

const body = {
  from: '2026-12-01',
  to: '2026-12-07',
  items: [{ at: '2026-12-07T10:00:00.000Z', type: 'SALE', staffId: 'u1', staffName: 'Kamran', refNo: '000001', amount: 30000, discount: 2000 }],
};

beforeEach(() => {
  sent = [];
  reply = () => body;
  activity = new ActivityLog(requester);
});

describe('ActivityLog.list', () => {
  it('asks for a range, both ends', async () => {
    await activity.list({ from: '2026-12-01', to: '2026-12-07' });
    expect(sent).toEqual([{ method: 'GET', path: '/reports/activity-log?from=2026-12-01&to=2026-12-07' }]);
  });

  it('leaves out an end that was not given', async () => {
    await activity.list({});
    expect(sent).toEqual([{ method: 'GET', path: '/reports/activity-log' }]);
  });

  it('hands back exactly what the server said', async () => {
    expect(await activity.list({})).toEqual(body);
  });
});

describe('ActivityLog error translation', () => {
  it('turns a network failure into NEEDS_INTERNET', async () => {
    reply = () => {
      throw new TransportError('NETWORK', 'NETWORK');
    };
    await expect(activity.list({})).rejects.toMatchObject({ code: 'NEEDS_INTERNET' });
  });

  it('turns a 403 into NOT_ALLOWED (a cashier has no reports.view)', async () => {
    reply = () => {
      throw new TransportError('AUTH', 'AUTH', 403);
    };
    await expect(activity.list({})).rejects.toMatchObject({ code: 'NOT_ALLOWED' });
  });

  it('turns a server failure into UNKNOWN', async () => {
    reply = () => {
      throw new TransportError('SERVER', 'SERVER', 500);
    };
    await expect(activity.list({})).rejects.toMatchObject({ code: 'UNKNOWN' });
  });
});
