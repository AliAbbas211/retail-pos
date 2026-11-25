import { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { formatRs, isLooseUnit } from '@retail-pos/core';
import type { PaymentMethod, PurchaseForReturn } from '@retail-pos/sync-client';
import { parseReturnQuantity, parseRupees } from '@retail-pos/pos-kit';
import { Button, Field, Chip, Message, Row, Section, s } from '../components/ui';
import { useApp } from '../lib/app-state';
import { fill, useLang } from '../lib/i18n';
import { errorCode, say } from '../lib/messages';
import { unitLabel } from '../lib/units';
import { colors, fonts, radius, space, type } from '../theme';

const METHODS: Array<{ id: PaymentMethod; label: string }> = [
  { id: 'CASH', label: 'Cash' },
  { id: 'EASYPAISA', label: 'Easypaisa' },
  { id: 'JAZZCASH', label: 'JazzCash' },
  { id: 'BANK_TRANSFER', label: 'Bank' },
  { id: 'CARD', label: 'Card' },
];

const newReturnId = () => `pret-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** Send goods of one purchase back to the supplier: pick how many of each line, see the credit, confirm. Owner and manager only; needs the internet. */
export default function PurchaseReturn() {
  const { core, refresh, syncNow } = useApp();
  const { lang, t } = useLang();
  const { purchaseId, supplierName } = useLocalSearchParams<{ purchaseId: string; supplierName?: string }>();

  const [bill, setBill] = useState<PurchaseForReturn>();
  const [loadError, setLoadError] = useState('');
  const [typed, setTyped] = useState<Record<number, string>>({});
  const [refundReceived, setRefundReceived] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('CASH');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ returnNo: string; creditTotal: number; refundReceived: number }>();
  // One id per return, kept until it works: pressing the button again after a lost answer cannot send the goods back twice.
  const returnId = useRef(newReturnId());

  useEffect(() => {
    let alive = true;
    core.purchasing
      .openForReturn(String(purchaseId))
      .then((b) => alive && setBill(b))
      .catch((e) => alive && setLoadError(say(errorCode(e), lang)));
    return () => {
      alive = false;
    };
  }, [core, purchaseId, lang]);

  const lines = useMemo(
    () =>
      (bill?.purchase.lines ?? []).map((l, i) => {
        const unit = core.cache.product(l.productId)?.unit ?? 'PIECE';
        const max = bill?.remaining[i] ?? 0;
        return { l, lineNo: i + 1, unit, loose: isLooseUnit(unit as never), max, parsed: parseReturnQuantity(typed[i + 1] ?? '', { loose: isLooseUnit(unit as never), max }) };
      }),
    [bill, typed, core],
  );

  const items = lines.filter((x) => 'qty' in x.parsed && x.parsed.qty > 0).map((x) => ({ lineNo: x.lineNo, quantity: (x.parsed as { qty: number }).qty }));
  const anyInvalid = lines.some((x) => 'error' in x.parsed);
  const refundPaisa = refundReceived.trim() ? parseRupees(refundReceived) : 0;

  const preview = useMemo(() => {
    if (!bill || items.length === 0 || anyInvalid) return undefined;
    try {
      return core.purchasing.previewReturn(bill, items);
    } catch {
      return undefined;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bill, typed, anyInvalid, core]);

  async function confirm() {
    if (!bill || !preview || refundPaisa === undefined) return;
    setBusy(true);
    setError('');
    try {
      const made = await core.purchasing.submitReturn(String(purchaseId), bill, {
        clientId: returnId.current,
        items,
        ...(refundPaisa > 0 && { refundReceived: refundPaisa, refundMethod: method }),
        ...(reason.trim() && { reason }),
      });
      returnId.current = newReturnId();
      setDone({ returnNo: made.returnNo, creditTotal: made.creditTotal, refundReceived: made.refundReceived });
      refresh();
      void syncNow();
    } catch (e) {
      setError(say(errorCode(e), lang));
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <View style={[s.screen, s.pad]}>
        <View style={{ backgroundColor: colors.card, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, padding: space.lg, marginBottom: space.md }}>
          <Text style={[type.heading, { marginBottom: space.xs }]}>{t('common.returnDoneTitle')}</Text>
          <Text style={type.small}>{fill(t('common.returnDoneNumber'), { no: done.returnNo })}</Text>
          <View style={{ marginTop: space.md }}>
            <Row left={t('purchaseReturn.creditFromSupplier')} right={formatRs(done.creditTotal)} bold last={done.refundReceived === 0} />
            {done.refundReceived > 0 ? <Row left={t('purchaseReturn.cashReceived')} right={formatRs(done.refundReceived)} bold last /> : null}
          </View>
        </View>
        <Button title={t('common.back')} kind="secondary" onPress={() => router.back()} />
      </View>
    );
  }

  if (loadError) {
    return (
      <View style={[s.screen, s.pad]}>
        <Message tone="danger" text={loadError} />
        <Button title={t('common.back')} kind="secondary" onPress={() => router.back()} />
      </View>
    );
  }
  if (!bill) {
    return (
      <View style={[s.screen, s.pad]}>
        <Text style={type.small}>{t('purchase.loading')}</Text>
      </View>
    );
  }

  const allReturned = bill.remaining.every((r) => r <= 0);

  return (
    <View style={s.screen}>
      <ScrollView contentContainerStyle={{ padding: space.md, paddingBottom: space.xl }} keyboardShouldPersistTaps="handled">
        <View style={{ backgroundColor: colors.green, borderRadius: radius.md, padding: space.md, marginBottom: space.md }}>
          <Text style={{ color: colors.onGreen, fontSize: 18, fontWeight: '700', fontFamily: fonts.bold }}>{fill(t('purchase.titleWithNo'), { no: bill.purchase.purchaseNo })}</Text>
          <Text style={{ color: colors.onGreenMuted, fontSize: 13 }}>
            {supplierName ? `${supplierName} · ` : ''}{t('common.total')} {formatRs(bill.purchase.total)}
          </Text>
        </View>

        {allReturned ? <Message tone="warn" text={t('purchaseReturn.allReturned')} /> : null}

        <Section title={t('purchaseReturn.howMuchTitle')}>
          {lines.map((x, idx) => (
            <View key={x.lineNo} style={{ paddingVertical: space.md, borderTopWidth: idx === 0 ? 0 : 1, borderTopColor: colors.line }}>
              <Text style={[type.body, { fontWeight: '600', fontFamily: fonts.semibold }]}>{x.l.name}</Text>
              <Text style={type.small}>
                {fill(t('purchaseReturn.boughtLine'), { qty: x.l.quantity, unit: unitLabel(x.unit), cost: formatRs(x.l.unitCost) })}
                {x.max < x.l.quantity ? fill(t('common.alreadyReturnedSuffix'), { max: x.max }) : ''}
              </Text>
              {x.max > 0 ? (
                <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: space.sm, marginTop: space.sm }}>
                  <View style={{ flex: 1 }}>
                    <Field
                      label={fill(t('common.howMuchReturnLabel'), { max: x.max })}
                      value={typed[x.lineNo] ?? ''}
                      onChangeText={(txt) => setTyped((p) => ({ ...p, [x.lineNo]: txt }))}
                      keyboardType={x.loose ? 'decimal-pad' : 'number-pad'}
                      placeholder="0"
                      accessibilityLabel={`${x.l.name} ${fill(t('common.howMuchReturnLabel'), { max: x.max })}`}
                      style={{ marginBottom: 0 }}
                    />
                  </View>
                  <Button title={t('common.all')} kind="secondary" small onPress={() => setTyped((p) => ({ ...p, [x.lineNo]: String(x.max) }))} />
                </View>
              ) : null}
              {'error' in x.parsed ? <Text style={{ color: colors.danger, fontSize: 13, marginTop: 4 }}>{x.parsed.error === 'RETURN_TOO_MANY' ? fill(t('common.onlyNReturnable'), { max: x.max }) : x.loose ? t('common.validQtyPlease') : t('common.wholeUnitsOnly')}</Text> : null}
            </View>
          ))}
        </Section>

        {preview ? (
          <Section title={t('common.hisaab')}>
            <Row left={t('purchaseReturn.creditFromSupplier')} right={formatRs(preview.creditTotal)} bold last />
          </Section>
        ) : null}

        {items.length > 0 ? (
          <>
            <Section title={t('purchaseReturn.cashBackQuestion')}>
              <View style={{ paddingTop: space.md }}>
                <Field value={refundReceived} onChangeText={setRefundReceived} keyboardType="decimal-pad" placeholder="0" />
                {refundPaisa && refundPaisa > 0 ? (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: space.sm }}>
                    {METHODS.map((m) => (
                      <Chip key={m.id} title={m.label} active={method === m.id} onPress={() => setMethod(m.id)} />
                    ))}
                  </View>
                ) : null}
              </View>
            </Section>

            <Section title={t('common.reasonOptional')}>
              <View style={{ paddingTop: space.md }}>
                <Field value={reason} onChangeText={setReason} placeholder={t('common.reasonPlaceholder')} />
              </View>
            </Section>
          </>
        ) : null}
      </ScrollView>
      <View style={{ padding: space.md, backgroundColor: colors.card, borderTopWidth: 1, borderTopColor: colors.line }}>
        {error ? <Message tone="danger" text={error} /> : null}
        <Button title={busy ? t('common.wait') : preview ? `${t('common.submitReturn')}  ${formatRs(preview.creditTotal)}` : t('common.submitReturn')} icon="checkmark-circle" disabled={busy || !preview || refundPaisa === undefined} onPress={confirm} />
      </View>
    </View>
  );
}
