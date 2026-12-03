import { useCallback, useEffect, useState } from 'react';
import { formatRs, toCsv, type ProductSales, type StockValue } from '@retail-pos/core';
import type { SalesReportView } from '@retail-pos/sync-client';
import { useApp } from '../lib/app';
import { downloadCsv } from '../lib/download';
import { errorText } from '../lib/errors';
import { Icon, type IconName } from '../lib/icons';
import { useLang } from '../lib/i18n';

const rupees = (paisa: number) => (paisa / 100).toFixed(2);

function StatCard({
  icon,
  tint,
  label,
  value,
  valueColor,
}: {
  icon: IconName;
  tint: 'primary' | 'ok' | 'danger' | 'neutral';
  label: string;
  value: string;
  valueColor?: string;
}) {
  return (
    <div className="stat">
      <span className={`stat-icon stat-icon-${tint}`}>
        <Icon name={icon} size={18} />
      </span>
      <div className="label">{label}</div>
      <div className="value" style={valueColor ? { color: valueColor } : undefined}>
        {value}
      </div>
    </div>
  );
}

type RangeKey = 'today' | 'week';

const todayShopDate = () => new Date(Date.now() + 300 * 60_000).toISOString().slice(0, 10);

interface Data {
  sales: SalesReportView;
  top: ProductSales[];
  stock: StockValue;
  udhaar: { total: number; items: Array<{ customerId: string; name: string; balance: number }> };
  payables: { total: number; items: Array<{ supplierId: string; name: string; balance: number }> };
}

export default function Dashboard() {
  const { core } = useApp();
  const { lang, t } = useLang();
  const [range, setRange] = useState<RangeKey>('today');
  const [data, setData] = useState<Data>();
  const [error, setError] = useState('');

  const load = useCallback(
    async (r: RangeKey) => {
      if (!core.session.can('reports.view')) return;
      setError('');
      try {
        const period = r === 'today' ? { from: todayShopDate(), to: todayShopDate() } : {};
        const [sales, top, stock, udhaar, payables] = await Promise.all([
          core.reports.salesReport(period),
          core.reports.topProducts({ ...period, by: 'revenue', limit: 5 }),
          core.reports.stockValue(),
          core.reports.udhaar(),
          core.reports.payables(),
        ]);
        setData({ sales, top: top.items, stock, udhaar, payables });
      } catch (e) {
        setData(undefined);
        setError(errorText(e, lang));
      }
    },
    [core, lang],
  );

  useEffect(() => void load(range), [range, load]);

  if (!core.session.can('reports.view')) {
    return <div className="msg msg-danger">{t('dashboard.permission')}</div>;
  }

  function exportCsv() {
    if (!data) return;
    const totals = data.sales.totals;
    const rows = [
      [t('dashboard.hisaabRange'), range === 'today' ? t('dashboard.today') : t('dashboard.last7Days')],
      [t('dashboard.grossSale'), rupees(totals.grossSales)],
      [t('common.discount'), rupees(totals.discounts)],
      [t('dashboard.refund'), rupees(totals.refunds)],
      [t('dashboard.cost'), rupees(totals.cost)],
      [t('dashboard.netSale'), rupees(totals.netSales)],
      [t('common.profit'), rupees(totals.profit)],
      [t('common.bills'), totals.bills],
      [t('dashboard.avgBill'), rupees(totals.averageBill)],
      [],
      [t('dashboard.topItems'), ''],
      [t('dashboard.name'), t('common.quantity'), t('dashboard.sale')],
      ...data.top.map((p) => [p.name, p.netQuantity, rupees(p.revenue)]),
      [],
      [t('dashboard.stockValueTitle'), ''],
      [t('dashboard.itemsInStock'), `${data.stock.inStock} / ${data.stock.products}`],
      [t('dashboard.costValue'), rupees(data.stock.costValue)],
      [t('dashboard.retailValue'), rupees(data.stock.retailValue)],
      [t('dashboard.potentialProfit'), rupees(data.stock.potentialProfit)],
      [],
      [`${t('dashboard.udhaarTitle')} (${t('common.total')} ${rupees(data.udhaar.total)})`, ''],
      ...data.udhaar.items.map((c) => [c.name, rupees(c.balance)]),
      [],
      [`${t('dashboard.payablesTitle')} (${t('common.total')} ${rupees(data.payables.total)})`, ''],
      ...data.payables.items.map((sup) => [sup.name, rupees(sup.balance)]),
    ];
    downloadCsv(`dashboard-${range}-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(rows));
  }

  return (
    <div>
      <h1 className="page-title">{t('nav.dashboard')}</h1>
      <div style={{ marginBottom: 20, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <span className={`chip ${range === 'today' ? 'active' : ''}`} onClick={() => setRange('today')}>
            {t('dashboard.today')}
          </span>
          <span className={`chip ${range === 'week' ? 'active' : ''}`} onClick={() => setRange('week')}>
            {t('dashboard.last7Days')}
          </span>
        </div>
        {data ? (
          <button className="btn btn-secondary" onClick={exportCsv}>
            <Icon name="download" size={15} />
            {t('dashboard.exportButton')}
          </button>
        ) : null}
      </div>

      {error ? <div className="msg msg-danger">{error}</div> : null}
      {!error && !data ? <div className="empty">{t('dashboard.loadingReports')}</div> : null}

      {data ? (
        <>
          <div className="stat-row" style={{ marginBottom: 20 }}>
            <StatCard icon="trending-up" tint="primary" label={t('dashboard.netSale')} value={formatRs(data.sales.totals.netSales)} />
            <StatCard
              icon="percent"
              tint={data.sales.totals.profit >= 0 ? 'ok' : 'danger'}
              label={t('common.profit')}
              value={formatRs(data.sales.totals.profit)}
              valueColor={data.sales.totals.profit >= 0 ? 'var(--ok)' : 'var(--danger)'}
            />
            <StatCard icon="receipt" tint="neutral" label={t('common.bills')} value={String(data.sales.totals.bills)} />
            <StatCard icon="clock" tint="neutral" label={t('dashboard.avgBill')} value={formatRs(data.sales.totals.averageBill)} />
          </div>

          <div className="card">
            <h2>{t('common.accountTitle')}</h2>
            <div className="row"><span>{t('dashboard.grossSale')}</span><span className="amt">{formatRs(data.sales.totals.grossSales)}</span></div>
            <div className="row"><span>{t('common.discount')}</span><span className="amt">{formatRs(data.sales.totals.discounts)}</span></div>
            <div className="row"><span>{t('dashboard.refund')}</span><span className="amt">{formatRs(data.sales.totals.refunds)}</span></div>
            <div className="row"><span>{t('dashboard.cost')}</span><span className="amt">{formatRs(data.sales.totals.cost)}</span></div>
          </div>

          <div className="card">
            <h2>{t('dashboard.topItems')}</h2>
            {data.top.length === 0 ? (
              <div className="empty">{t('dashboard.noSales')}</div>
            ) : (
              data.top.map((p) => (
                <div className="row" key={p.productId}>
                  <span>{p.name} · {p.netQuantity} unit</span>
                  <span className="amt">{formatRs(p.revenue)}</span>
                </div>
              ))
            )}
          </div>

          <div className="card">
            <h2>{t('dashboard.stockValueTitle')}</h2>
            <div className="row"><span>{t('dashboard.itemsInStock')}</span><span className="amt">{data.stock.inStock} / {data.stock.products}</span></div>
            <div className="row"><span>{t('dashboard.costValue')}</span><span className="amt">{formatRs(data.stock.costValue)}</span></div>
            <div className="row"><span>{t('dashboard.retailValue')}</span><span className="amt">{formatRs(data.stock.retailValue)}</span></div>
            <div className="row"><span>{t('dashboard.potentialProfit')}</span><span className="amt">{formatRs(data.stock.potentialProfit)}</span></div>
          </div>

          <div className="stat-row">
            <div className="card" style={{ flex: 1, minWidth: 280 }}>
              <h2>{t('dashboard.udhaarTitle')} — {formatRs(data.udhaar.total)}</h2>
              {data.udhaar.items.length === 0 ? <div className="empty">{t('dashboard.noUdhaar')}</div> : data.udhaar.items.map((c) => (
                <div className="row" key={c.customerId}><span>{c.name}</span><span className="amt">{formatRs(c.balance)}</span></div>
              ))}
            </div>
            <div className="card" style={{ flex: 1, minWidth: 280 }}>
              <h2>{t('dashboard.payablesTitle')} — {formatRs(data.payables.total)}</h2>
              {data.payables.items.length === 0 ? <div className="empty">{t('dashboard.noPayables')}</div> : data.payables.items.map((sup) => (
                <div className="row" key={sup.supplierId}><span>{sup.name}</span><span className="amt">{formatRs(sup.balance)}</span></div>
              ))}
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
