import { describe, expect, it } from 'vitest';
import { orderProgressSteps } from '../src/lib/customer/order-progress';

describe('orderProgressSteps', () => {
  it('marks only PLACED as current when PENDING', () => {
    expect(orderProgressSteps('PENDING')).toEqual([
      { key: 'PLACED', state: 'current' },
      { key: 'ACCEPTED', state: 'upcoming' },
      { key: 'READY', state: 'upcoming' },
      { key: 'COMPLETED', state: 'upcoming' },
    ]);
  });

  it('marks earlier steps done and the matching step current when ACCEPTED', () => {
    expect(orderProgressSteps('ACCEPTED')).toEqual([
      { key: 'PLACED', state: 'done' },
      { key: 'ACCEPTED', state: 'current' },
      { key: 'READY', state: 'upcoming' },
      { key: 'COMPLETED', state: 'upcoming' },
    ]);
  });

  it('marks every step done when COMPLETED', () => {
    const steps = orderProgressSteps('COMPLETED');
    expect(steps?.every((s) => s.state === 'done')).toBe(true);
  });

  it('marks READY as current with PLACED/ACCEPTED done', () => {
    const steps = orderProgressSteps('READY');
    expect(steps?.map((s) => s.state)).toEqual(['done', 'done', 'current', 'upcoming']);
  });

  it('returns undefined for REJECTED and CANCELLED -- these show a plain banner, not a tracker', () => {
    expect(orderProgressSteps('REJECTED')).toBeUndefined();
    expect(orderProgressSteps('CANCELLED')).toBeUndefined();
  });
});
