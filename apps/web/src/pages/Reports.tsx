import { useCallback, useEffect, useState } from 'react';
import { formatRs, toCsv, type ProductSales } from '@retail-pos/core';
import type { SalesReportView } from '@retail-pos/sync-client';
import { useApp } from '../lib/app';
import { downloadCsv } from '../lib/download';
import { errorText } from '../lib/errors';
import { useLang } from '../lib/i18n';

const rupees = (paisa: number) => (paisa / 100).toFixed(2);

/** Shop-day date helpers (UTC+5, same offset reports.ts uses server-side), exported so the preset
 * math (last 7 days, this month) is unit-testable without rendering the page. */
export const todayShopDate = () => new Date(Date.now() + 300 * 60_000).toISOString().slice(0, 10);
export const daysAgo = (n: number) => new Date(Date.now() + 300 * 60_000 - n * 86_400_000).toISOString().slice(0, 10);
export const monthStart = () => `${todayShopDate().slice(0, 7)}-01`;

type Preset = 'last7' | 'thisMonth' | 'custom';
type SortBy = 'quantity' | 'revenue' | 'profit';

export default function Reports() {
  const { core } = useApp();
  const { lang, t } = useLang();
  const canView = core.session.can('reports.view');

  const [preset, setPreset] = useState<Preset>('last7');
  const [from, setFrom] = useState(daysAgo(6));
  const [to, setTo] = useState(todayShopDate());
  const [sortBy, setSortBy] = useState<SortBy>('revenue');
  const [sales, setSales] = useState<SalesReportView>();
  const [top, setTop] = useState<ProductSales[]>();
  const [error, setError] = useState('');

  const load = useCallback(
    async (range: { from: string; to: string }, by: SortBy) => {
      if (!canView) return;
      setError('');
      if (range.from > range.to) {
        setError(t('reports.invalidRange'));
        setSales(undefined);
        setTop(undefined);
        return;
      }
      try {
        const [s, p] = await Promise.all([core.reports.salesReport(range), core.reports.topProducts({ ...range, by, limit: 50 })]);
        setSales(s);
        setTop(p.items);
      } catch (e) {
        setSales(undefined);
        setTop(undefined);
        setError(errorText(e, lang));
      }
    },
    [core, canView, lang, t],
  );

  useEffect(() => void load({ from, to }, sortBy), [from, to, sortBy, load]);

  function applyPreset(p: Preset) {
    setPreset(p);
    if (p === 'last7') { setFrom(daysAgo(6)); setTo(todayShopDate()); }
    else if (p === 'thisMonth') { setFrom(monthStart()); setTo(todayShopDate()); }
  }

  function exportCsv() {
    if (!sales || !top) return;
    const rows = [
      [t('reports.from'), from, t('reports.to'), to],
      [],
      [t('reports.date'), t('reports.bills'), t('common.discount'), t('dashboard.refund'), t('dashboard.netSale'), t('dashboard.cost'), t('common.profit')],
      ...sales.days.map((d) => [d.date, d.bills, rupees(d.discounts), rupees(d.refunds), rupees(d.netSales), rupees(d.cost), rupees(d.profit)]),
      [t('common.total'), sales.totals.bills, rupees(sales.totals.discounts), rupees(sales.totals.refunds), rupees(sales.totals.netSales), rupees(sales.totals.cost), rupees(sales.totals.profit)],
      [],
      [t('reports.topProductsTitle'), '', '', ''],
      [t('dashboard.name'), t('common.quantity'), t('dashboard.sale'), t('common.profit')],
      ...top.map((p) => [p.name, p.netQuantity, rupees(p.revenue), rupees(p.profit)]),
    ];
    downloadCsv(`reports-${from}-to-${to}.csv`, toCsv(rows));
  }

  if (!canView) {
    return <div className="msg msg-danger">{t('dashboard.permission')}</div>;
  }

  return (
    <div>
      <h1 className="page-title">{t('nav.reports')}</h1>

      <div style={{ marginBottom: 16, display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <span className={`chip ${preset === 'last7' ? 'active' : ''}`} onClick={() => applyPreset('last7')}>{t('reports.rangeLast7')}</span>
          <span className={`chip ${preset === 'thisMonth' ? 'active' : ''}`} onClick={() => applyPreset('thisMonth')}>{t('reports.rangeThisMonth')}</span>
          <span className={`chip ${preset === 'custom' ? 'active' : ''}`} onClick={() => setPreset('custom')}>{t('reports.rangeCustom')}</span>
          {preset === 'custom' ? (
            <>
              <input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
              <span>{t('reports.to')}</span>
              <input type="date" value={to} min={from} max={todayShopDate()} onChange={(e) => setTo(e.target.value)} />
            </>
          ) : null}
        </div>
        {sales ? (
          <button className="btn btn-secondary" onClick={exportCsv}>{t('reports.exportButton')}</button>
        ) : null}
      </div>

      {error ? <div className="msg msg-danger">{error}</div> : null}
      {!error && !sales ? <div className="empty">{t('dashboard.loadingReports')}</div> : null}

      {sales ? (
        <>
          <div className="stat-row" style={{ marginBottom: 20 }}>
            <div className="stat"><div className="label">{t('dashboard.netSale')}</div><div className="value">{formatRs(sales.totals.netSales)}</div></div>
            <div className="stat"><div className="label">{t('common.profit')}</div><div className="value" style={{ color: sales.totals.profit >= 0 ? 'var(--ok)' : 'var(--danger)' }}>{formatRs(sales.totals.profit)}</div></div>
            <div className="stat"><div className="label">{t('reports.bills')}</div><div className="value">{sales.totals.bills}</div></div>
            <div className="stat"><div className="label">{t('dashboard.avgBill')}</div><div className="value">{formatRs(sales.totals.averageBill)}</div></div>
          </div>

          <div className="card" style={{ padding: 0, marginBottom: 20 }}>
            <h2 style={{ padding: '14px 16px 0' }}>{t('reports.dayByDay')}</h2>
            <table>
              <thead>
                <tr>
                  <th>{t('reports.date')}</th>
                  <th style={{ textAlign: 'right' }}>{t('reports.bills')}</th>
                  <th style={{ textAlign: 'right' }}>{t('dashboard.netSale')}</th>
                  <th style={{ textAlign: 'right' }}>{t('dashboard.cost')}</th>
                  <th style={{ textAlign: 'right' }}>{t('common.profit')}</th>
                </tr>
              </thead>
              <tbody>
                {sales.days.map((d) => (
                  <tr key={d.date}>
                    <td>{d.date}</td>
                    <td style={{ textAlign: 'right' }}>{d.bills}</td>
                    <td style={{ textAlign: 'right' }}>{formatRs(d.netSales)}</td>
                    <td style={{ textAlign: 'right' }}>{formatRs(d.cost)}</td>
                    <td style={{ textAlign: 'right' }}>{formatRs(d.profit)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {sales.days.every((d) => d.bills === 0) ? <div className="empty">{t('reports.noDataInRange')}</div> : null}
          </div>

          <div className="card" style={{ padding: 0 }}>
            <div style={{ padding: '14px 16px 0', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <h2>{t('reports.topProductsTitle')}</h2>
              <div style={{ display: 'flex', gap: 6 }}>
                <span className={`chip ${sortBy === 'quantity' ? 'active' : ''}`} onClick={() => setSortBy('quantity')}>{t('reports.sortByQuantity')}</span>
                <span className={`chip ${sortBy === 'revenue' ? 'active' : ''}`} onClick={() => setSortBy('revenue')}>{t('reports.sortByRevenue')}</span>
                <span className={`chip ${sortBy === 'profit' ? 'active' : ''}`} onClick={() => setSortBy('profit')}>{t('reports.sortByProfit')}</span>
              </div>
            </div>
            <table>
              <thead>
                <tr>
                  <th>{t('dashboard.name')}</th>
                  <th style={{ textAlign: 'right' }}>{t('common.quantity')}</th>
                  <th style={{ textAlign: 'right' }}>{t('dashboard.sale')}</th>
                  <th style={{ textAlign: 'right' }}>{t('common.profit')}</th>
                </tr>
              </thead>
              <tbody>
                {(top ?? []).map((p) => (
                  <tr key={p.productId}>
                    <td>{p.name}</td>
                    <td style={{ textAlign: 'right' }}>{p.netQuantity}</td>
                    <td style={{ textAlign: 'right' }}>{formatRs(p.revenue)}</td>
                    <td style={{ textAlign: 'right' }}>{formatRs(p.profit)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {top && top.length === 0 ? <div className="empty">{t('dashboard.noSales')}</div> : null}
          </div>
        </>
      ) : null}
    </div>
  );
}
