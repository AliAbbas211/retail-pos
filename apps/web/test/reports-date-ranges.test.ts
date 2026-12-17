import { describe, expect, it } from 'vitest';
import { daysAgo, monthStart, todayShopDate } from '../src/pages/Reports';

describe('Reports.tsx date-range presets', () => {
  it('"Last 7 days" (daysAgo(6) .. today) is exactly a 7-day window, oldest day first', () => {
    const from = daysAgo(6);
    const to = todayShopDate();
    expect(from < to || from === to).toBe(true);
    const diffDays = (Date.parse(to) - Date.parse(from)) / 86_400_000;
    expect(diffDays).toBe(6);
  });

  it('"This month" starts on the 1st of the current shop-day month', () => {
    expect(monthStart()).toBe(`${todayShopDate().slice(0, 7)}-01`);
    expect(monthStart() <= todayShopDate()).toBe(true);
  });

  it('every preset returns a YYYY-MM-DD string', () => {
    for (const d of [todayShopDate(), daysAgo(6), monthStart()]) {
      expect(d).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });
});
