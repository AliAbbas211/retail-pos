import { useCallback, useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { router } from 'expo-router';
import { formatRs, type ProductSales, type StockValue } from '@retail-pos/core';
import type { SalesReportView } from '@retail-pos/sync-client';
import { Button, Chip, EmptyState, Message, Row, Section, s } from '../components/ui';
import { useApp } from '../lib/app-state';
import { fill, useLang } from '../lib/i18n';
import { errorCode, say } from '../lib/messages';
import { colors, fonts, space, type } from '../theme';

type RangeKey = 'today' | 'week';

/** Shop day (UTC+5, same as core's reports), for "aaj" — mirrors packages/core/src/reports.ts's OFFSET_MINUTES. */
const todayShopDate = () => new Date(Date.now() + 300 * 60_000).toISOString().slice(0, 10);

interface Data {
  sales: SalesReportView;
  top: ProductSales[];
  stock: StockValue;
  udhaar: { count: number; total: number; items: Array<{ customerId: string; name: string; phone?: string; balance: number }> };
  payables: { count: number; total: number; items: Array<{ supplierId: string; name: string; phone?: string; balance: number }> };
}

/** Owner/manager dashboard: sales, best sellers, stock value, udhaar and payables. Needs the internet. */
export default function Reports() {
  const { core } = useApp();
  const { lang, t } = useLang();
  const [range, setRange] = useState<RangeKey>('today');
  const [data, setData] = useState<Data>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);

  const load = useCallback(
    async (r: RangeKey) => {
      setBusy(true);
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
        setError(say(errorCode(e), lang));
      } finally {
        setBusy(false);
      }
    },
    [core, lang],
  );

  useEffect(() => {
    void load(range);
  }, [range, load]);

  if (!core.session.can('reports.view')) {
    return (
      <View style={[s.screen, s.pad]}>
        <Message tone="warn" text={t('reports.permission')} />
        <Button title={t('common.back')} kind="secondary" onPress={() => router.back()} />
      </View>
    );
  }

  return (
    <ScrollView style={s.screen} contentContainerStyle={{ padding: space.lg }}>
      <View style={{ flexDirection: 'row', marginBottom: space.lg }}>
        <Chip title={t('common.today')} active={range === 'today'} onPress={() => setRange('today')} />
        <Chip title={t('common.last7Days')} active={range === 'week'} onPress={() => setRange('week')} />
      </View>

      {error ? (
        <View>
          <Message tone="danger" text={error} />
          <Button title={t('common.retry')} kind="secondary" onPress={() => load(range)} />
        </View>
      ) : busy && !data ? (
        <EmptyState icon="hourglass-outline" title={t('reports.loading')} />
      ) : data ? (
        <>
          <Section title={range === 'today' ? t('reports.todaySales') : t('reports.weekSales')}>
            <Row left="Bills" right={String(data.sales.totals.bills)} />
            <Row left={t('reports.grossSale')} right={formatRs(data.sales.totals.grossSales)} />
            <Row left={t('common.discount')} right={formatRs(data.sales.totals.discounts)} />
            <Row left={t('reports.refund')} right={formatRs(data.sales.totals.refunds)} />
            <Row left={t('reports.netSale')} right={formatRs(data.sales.totals.netSales)} bold />
            <Row left={t('reports.cost')} right={formatRs(data.sales.totals.cost)} />
            <Row left="Profit" right={formatRs(data.sales.totals.profit)} bold color={data.sales.totals.profit >= 0 ? colors.ok : colors.danger} />
            <Row left={t('reports.averageBill')} right={formatRs(data.sales.totals.averageBill)} last />
          </Section>

          <Section title={t('reports.topSellingTitle')} footer={data.top.length === 0 ? t('reports.noSalesPeriod') : undefined}>
            {data.top.length === 0 ? (
              <Row left={t('reports.noItems')} last />
            ) : (
              data.top.map((p, i) => (
                <Row key={p.productId} left={`${p.name}  ·  ${p.netQuantity} unit`} right={formatRs(p.revenue)} last={i === data.top.length - 1} />
              ))
            )}
          </Section>

          <Section title={t('reports.stockValueTitle')}>
            <Row left={t('common.items')} right={`${data.stock.inStock} / ${data.stock.products}`} />
            <Row left={t('reports.costValue')} right={formatRs(data.stock.costValue)} />
            <Row left={t('reports.retailValue')} right={formatRs(data.stock.retailValue)} />
            <Row left={t('reports.potentialProfit')} right={formatRs(data.stock.potentialProfit)} last />
          </Section>

          <Section title={t('reports.udhaarToCollect')} footer={data.udhaar.items.length === 0 ? t('reports.noUdhaar') : undefined}>
            {data.udhaar.items.length === 0 ? (
              <Row left={t('reports.noUdhaarShort')} last />
            ) : (
              <>
                <Row left={t('common.total')} right={formatRs(data.udhaar.total)} bold />
                {data.udhaar.items.map((c, i) => (
                  <Row key={c.customerId} left={c.name} right={formatRs(c.balance)} last={i === data.udhaar.items.length - 1} />
                ))}
              </>
            )}
          </Section>

          <Section title={t('reports.payablesToPay')} footer={data.payables.items.length === 0 ? t('reports.noPayables') : undefined}>
            {data.payables.items.length === 0 ? (
              <Row left={t('reports.noPayablesShort')} last />
            ) : (
              <>
                <Row left={t('common.total')} right={formatRs(data.payables.total)} bold />
                {data.payables.items.map((sup, i) => (
                  <Row key={sup.supplierId} left={sup.name} right={formatRs(sup.balance)} last={i === data.payables.items.length - 1} />
                ))}
              </>
            )}
          </Section>

          <Text style={[type.small, { textAlign: 'center', marginBottom: space.lg }]}>
            {range === 'today' ? todayShopDate() : fill(t('reports.dateRange'), { from: data.sales.from ?? '', to: data.sales.to ?? '' })}
          </Text>
        </>
      ) : null}
    </ScrollView>
  );
}
