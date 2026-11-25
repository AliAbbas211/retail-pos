import { useCallback, useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { formatRs } from '@retail-pos/core';
import type { PurchaseReceipt, PurchaseReturnReceipt } from '@retail-pos/sync-client';
import { Button, EmptyState, Message, Row, Section, s } from '../components/ui';
import { useApp } from '../lib/app-state';
import { fill, useLang } from '../lib/i18n';
import { errorCode, say } from '../lib/messages';
import { unitLabel } from '../lib/units';
import { colors, fonts, radius, space, type } from '../theme';

const when = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

/** One purchase: its lines, totals, and any returns already made on it. Owner and manager only; needs the internet. */
export default function Purchase() {
  const { core } = useApp();
  const { lang, t } = useLang();
  const { id, supplierName } = useLocalSearchParams<{ id: string; supplierName?: string }>();

  const [purchase, setPurchase] = useState<PurchaseReceipt>();
  const [returns, setReturns] = useState<PurchaseReturnReceipt[]>();
  const [loadError, setLoadError] = useState('');

  const load = useCallback(async () => {
    setLoadError('');
    try {
      const [p, r] = await Promise.all([core.purchasing.purchase(String(id)), core.purchasing.purchaseReturns(String(id))]);
      setPurchase(p);
      setReturns(r);
    } catch (e) {
      setLoadError(say(errorCode(e), lang));
    }
  }, [core, id, lang]);

  useEffect(() => void load(), [load]);

  if (loadError) {
    return (
      <View style={[s.screen, s.pad]}>
        <Message tone="danger" text={loadError} />
        <Button title={t('common.back')} kind="secondary" onPress={() => router.back()} />
      </View>
    );
  }
  if (!purchase || !returns) {
    return (
      <View style={[s.screen, s.pad]}>
        <Text style={type.small}>{t('purchase.loading')}</Text>
      </View>
    );
  }

  const returnedQty = new Map<string, number>();
  for (const r of returns) for (const l of r.lines) returnedQty.set(l.productId, (returnedQty.get(l.productId) ?? 0) + l.quantity);
  const anythingLeft = purchase.lines.some((l) => (returnedQty.get(l.productId) ?? 0) < l.quantity);

  return (
    <View style={s.screen}>
      <ScrollView contentContainerStyle={{ padding: space.md, paddingBottom: space.xl }}>
        <View style={{ backgroundColor: colors.green, borderRadius: radius.md, padding: space.md, marginBottom: space.md }}>
          <Text style={{ color: colors.onGreen, fontSize: 18, fontWeight: '700', fontFamily: fonts.bold }}>{fill(t('purchase.titleWithNo'), { no: purchase.purchaseNo })}</Text>
          <Text style={{ color: colors.onGreenMuted, fontSize: 13 }}>
            {supplierName ? `${supplierName} · ` : ''}
            {when(purchase.createdAt)}
          </Text>
        </View>

        <Section title={t('common.items')}>
          {purchase.lines.map((l, i) => (
            <Row
              key={l.productId}
              left={`${l.name} · ${l.quantity} ${unitLabel(core.cache.product(l.productId)?.unit ?? 'PIECE')} × ${formatRs(l.unitCost)}`}
              right={formatRs(l.net)}
              last={i === purchase.lines.length - 1}
            />
          ))}
        </Section>

        <Section title={t('common.hisaab')}>
          <Row left={t('common.subtotal')} right={formatRs(purchase.subtotal)} />
          {purchase.discount > 0 ? <Row left={t('common.discount')} right={`-${formatRs(purchase.discount)}`} /> : null}
          <Row left={t('common.total')} right={formatRs(purchase.total)} bold />
          {purchase.paid > 0 ? <Row left={t('common.paidNow')} right={formatRs(purchase.paid)} /> : null}
          <Row left={t('common.supplierOwed')} right={formatRs(purchase.credit)} bold last />
        </Section>

        <Section title={t('purchase.returnsTitle')}>
          {returns.length === 0 ? (
            <EmptyState icon="return-up-back-outline" title={t('common.noReturnsYet')} />
          ) : (
            returns.map((r, i) => (
              <Row key={r.id} left={`${r.returnNo} · ${when(r.createdAt)}`} right={formatRs(r.creditTotal)} color={colors.ok} last={i === returns.length - 1} />
            ))
          )}
        </Section>

        {anythingLeft ? (
          <Button title={t('common.startReturn')} icon="return-up-back-outline" kind="secondary" onPress={() => router.push({ pathname: '/purchase-return', params: { purchaseId: purchase.id, supplierName: supplierName ?? '' } })} />
        ) : null}
      </ScrollView>
    </View>
  );
}
