import type { ActivityEntry } from '@retail-pos/core';
import type { Requester } from './catalog';
import type { Range } from './reports';
import { TransportError } from './types';

export interface ActivityLogView extends Range {
  items: ActivityEntry[];
}

export type ActivityLogErrorCode = 'NEEDS_INTERNET' | 'NOT_ALLOWED' | 'UNKNOWN';

export class ActivityLogError extends Error {
  constructor(readonly code: ActivityLogErrorCode) {
    super(code);
    this.name = 'ActivityLogError';
  }
}

function query(params: Record<string, string | undefined>): string {
  const parts = Object.entries(params)
    .filter((e): e is [string, string] => e[1] !== undefined)
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`);
  return parts.length > 0 ? `?${parts.join('&')}` : '';
}

/**
 * Who billed, discounted or returned something, newest first -- a view over the shop's sales/returns,
 * not a separate log. Owner and manager only (same gate as Reports).
 */
export class ActivityLog {
  constructor(private readonly api: Requester) {}

  async list(range: Range = {}): Promise<ActivityLogView> {
    return this.call('GET', `/reports/activity-log${query({ from: range.from, to: range.to })}`);
  }

  private async call<T>(method: 'GET', path: string): Promise<T> {
    try {
      return (await this.api.request(method, path)) as T;
    } catch (e) {
      if (e instanceof TransportError) {
        if (e.kind === 'NETWORK') throw new ActivityLogError('NEEDS_INTERNET');
        if (e.kind === 'AUTH' && e.status === 403) throw new ActivityLogError('NOT_ALLOWED');
        throw new ActivityLogError('UNKNOWN');
      }
      throw e;
    }
  }
}
