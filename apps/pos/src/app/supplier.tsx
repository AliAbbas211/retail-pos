import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { formatRs } from '@retail-pos/core';
import type { PaymentMethod, SupplierLedgerEntry, SupplierView } from '@retail-pos/sync-client';
import { parseRupees } from '@retail-pos/pos-kit';
import { Button, Chip, EmptyState, Field, Message, Row, Section, s } from '../components/ui';
import { useApp } from '../lib/app-state';
import { fill, useLang } from '../lib/i18n';
import { errorCode, say } from '../lib/messages';
import { colors, fonts, space, type } from '../theme';

const METHODS: Array<{ id: PaymentMethod; label: string }> = [
  { id: 'CASH', label: 'Cash' },
  { id: 'EASYPAISA', label: 'Easypaisa' },
  { id: 'JAZZCASH', label: 'JazzCash' },
  { id: 'BANK_TRANSFER', label: 'Bank' },
  { id: 'CARD', label: 'Card' },
];

const when = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

/** One supplier: what we owe, the statement, and paying them. Owner and manager only; needs the internet. */
export default function Supplier() {
  const { core, refresh } = useApp();
  const { lang, t } = useLang();
  const { id } = useLocalSearchParams<{ id: string }>();

  const LABEL: Record<SupplierLedgerEntry['type'], string> = {
    PURCHASE: t('supplier.labelPurchase'),
    PAYMENT: t('supplier.labelPayment'),
    RETURN: t('supplier.labelReturn'),
    REFUND: t('supplier.labelRefund'),
  };

  const [supplier, setSupplier] = useState<SupplierView>();
  const [ledger, setLedger] = useState<SupplierLedgerEntry[]>();
  const [loadError, setLoadError] = useState('');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('CASH');
  const [message, setMessage] = useState<{ tone: 'ok' | 'danger'; text: string }>();
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoadError('');
    try {
      const [s, l] = await Promise.all([core.purchasing.supplier(String(id)), core.purchasing.ledger(String(id))]);
      setSupplier(s);
      setLedger(l.slice().reverse());
    } catch (e) {
      setLoadError(say(errorCode(e), lang));
    }
  }, [core, id, lang]);

  useEffect(() => void load(), [load]);

  async function pay() {
    const paisa = parseRupees(amount);
    if (!paisa) return setMessage({ tone: 'danger', text: say('AMOUNT_INVALID', lang) });
    setBusy(true);
    setMessage(undefined);
    try {
      await core.purchasing.pay(String(id), { amount: paisa, method });
      setAmount('');
      setMessage({ tone: 'ok', text: fill(t('supplier.paymentDone'), { amt: formatRs(paisa) }) });
      refresh();
      await load();
    } catch (e) {
      setMessage({ tone: 'danger', text: say(errorCode(e), lang) });
    } finally {
      setBusy(false);
    }
  }

  if (loadError) {
    return (
      <View style={[s.screen, s.pad]}>
        <Message tone="danger" text={loadError} />
        <Button title={t('common.back')} kind="secondary" onPress={() => router.back()} />
      </View>
    );
  }
  if (!supplier) {
    return (
      <View style={[s.screen, s.pad]}>
        <Text style={type.small}>{t('supplier.loading')}</Text>
      </View>
    );
  }

  return (
    <View style={s.screen}>
      <ScrollView contentContainerStyle={{ padding: space.md, paddingBottom: space.xl }} keyboardShouldPersistTaps="handled">
        <View style={{ backgroundColor: colors.green, borderRadius: 12, padding: space.md, marginBottom: space.md }}>
          <Text style={{ color: colors.onGreen, fontSize: 18, fontWeight: '700', fontFamily: fonts.bold }}>{supplier.name}</Text>
          {supplier.phone ? <Text style={{ color: colors.onGreenMuted, fontSize: 13 }}>{supplier.phone}</Text> : null}
          <Text style={{ color: colors.onGreenMuted, fontSize: 13, marginTop: 4 }}>{t('supplier.weOwe')}</Text>
          <Text style={[type.money, { color: colors.onGreen, fontSize: 28 }]}>{formatRs(supplier.payable)}</Text>
        </View>

        <View style={{ marginBottom: space.md }}>
          <Button title={t('common.newPurchase')} icon="cart-outline" kind="dark" onPress={() => router.push({ pathname: '/new-purchase', params: { supplierId: supplier.id, supplierName: supplier.name } })} />
        </View>

        {supplier.payable > 0 ? (
          <Section title={t('supplier.paySectionTitle')}>
            <View style={{ paddingTop: space.md }}>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
                {METHODS.map((m) => (
                  <Chip key={m.id} title={m.label} active={method === m.id} onPress={() => setMethod(m.id)} />
                ))}
              </View>
              <Field value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder={t('common.howManyRupeesShort')} />
              {message ? <Message tone={message.tone} text={message.text} /> : null}
              <Button title={busy ? t('common.wait') : t('supplier.savePayment')} icon="checkmark-circle" disabled={busy} onPress={pay} style={{ marginBottom: space.md }} />
            </View>
          </Section>
        ) : null}

        <Section title={t('supplier.statementTitle')}>
          {!ledger || ledger.length === 0 ? (
            <EmptyState icon="document-text-outline" title={t('common.nothingYet')} />
          ) : (
            ledger.map((e, i) => {
              const row = (
                <Row
                  left={`${LABEL[e.type]} · ${when(e.createdAt)}`}
                  right={`${e.amount >= 0 ? '+' : '-'}${formatRs(Math.abs(e.amount))}`}
                  color={e.amount >= 0 ? colors.danger : colors.ok}
                  last={i === ledger.length - 1}
                />
              );
              if (!e.purchaseId) return <View key={e.id}>{row}</View>;
              return (
                <Pressable key={e.id} onPress={() => router.push({ pathname: '/purchase', params: { id: e.purchaseId!, supplierName: supplier.name } })}>
                  {row}
                </Pressable>
              );
            })
          )}
        </Section>
      </ScrollView>
    </View>
  );
}
