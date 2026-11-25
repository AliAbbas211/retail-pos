import { useCallback, useEffect, useMemo, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { formatRs } from '@retail-pos/core';
import type { CustomerLedgerEntry, PaymentMethod } from '@retail-pos/sync-client';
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

/**
 * One customer: their udhaar balance (from the phone, so it works offline), taking a payment (also offline — it
 * queues like any other sale), and the full statement from the server (sales on credit, payments and returns —
 * the phone never keeps that history locally, so this one part needs the internet).
 */
export default function Customer() {
  const { core, tick, refresh, syncNow } = useApp();
  const { lang, t } = useLang();
  const { id } = useLocalSearchParams<{ id: string }>();

  const LABEL: Record<CustomerLedgerEntry['type'], string> = {
    SALE: t('customer.labelSale'),
    PAYMENT: t('customer.labelPayment'),
    RETURN: t('customer.labelReturn'),
  };

  const customer = useMemo(() => core.shop.customer(String(id)), [core, id, tick]);

  const [ledger, setLedger] = useState<CustomerLedgerEntry[]>();
  const [ledgerError, setLedgerError] = useState('');
  const [loadingLedger, setLoadingLedger] = useState(false);
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('CASH');
  const [message, setMessage] = useState<{ tone: 'ok' | 'danger'; text: string }>();
  const [busy, setBusy] = useState(false);

  const loadLedger = useCallback(async () => {
    setLedgerError('');
    setLoadingLedger(true);
    try {
      const l = await core.customers.ledger(String(id));
      setLedger(l.slice().reverse());
    } catch (e) {
      setLedgerError(say(errorCode(e), lang));
    } finally {
      setLoadingLedger(false);
    }
  }, [core, id, lang]);

  useEffect(() => void loadLedger(), [loadLedger]);

  async function take() {
    if (!customer) return;
    const paisa = parseRupees(amount);
    if (!paisa) return setMessage({ tone: 'danger', text: say('AMOUNT_INVALID', lang) });
    setBusy(true);
    setMessage(undefined);
    try {
      await core.shop.recordPayment({ customerId: customer.id, amount: paisa, method });
      setAmount('');
      setMessage({ tone: 'ok', text: fill(t('udhaar.paymentRecorded'), { amt: formatRs(paisa) }) });
      refresh();
      void syncNow();
    } catch (e) {
      setMessage({ tone: 'danger', text: say(errorCode(e), lang) });
    } finally {
      setBusy(false);
    }
  }

  if (!customer) {
    return (
      <View style={[s.screen, s.pad]}>
        <Message tone="danger" text={say('CUSTOMER_NOT_FOUND', lang)} />
        <Button title={t('common.back')} kind="secondary" onPress={() => router.back()} />
      </View>
    );
  }

  return (
    <View style={s.screen}>
      <ScrollView contentContainerStyle={{ padding: space.md, paddingBottom: space.xl }} keyboardShouldPersistTaps="handled">
        <View style={{ backgroundColor: colors.green, borderRadius: 12, padding: space.md, marginBottom: space.md }}>
          <Text style={{ color: colors.onGreen, fontSize: 18, fontWeight: '700', fontFamily: fonts.bold }}>{customer.name}</Text>
          <Text style={{ color: colors.onGreenMuted, fontSize: 13 }}>{customer.phone}</Text>
          <Text style={{ color: colors.onGreenMuted, fontSize: 13, marginTop: 4 }}>{t('customer.theyOwe')}</Text>
          <Text style={[type.money, { color: colors.onGreen, fontSize: 28 }]}>{formatRs(customer.udhaarBalance)}</Text>
          {customer.creditLimit !== undefined ? (
            <Text style={{ color: colors.onGreenMuted, fontSize: 12, marginTop: 2 }}>{fill(t('customer.creditLimitLine'), { amt: formatRs(customer.creditLimit) })}</Text>
          ) : null}
        </View>

        {customer.udhaarBalance > 0 ? (
          <Section title={t('customer.paySectionTitle')}>
            <View style={{ paddingTop: space.md }}>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
                {METHODS.map((m) => (
                  <Chip key={m.id} title={m.label} active={method === m.id} onPress={() => setMethod(m.id)} />
                ))}
              </View>
              <Field value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder={t('udhaar.amountReceivedPlaceholder')} />
              {message ? <Message tone={message.tone} text={message.text} /> : null}
              <Button title={busy ? t('common.wait') : t('udhaar.submitPayment')} icon="checkmark-circle" disabled={busy} onPress={take} style={{ marginBottom: space.md }} />
            </View>
          </Section>
        ) : null}

        <Section title={t('customer.statementTitle')}>
          {loadingLedger && !ledger ? (
            <Text style={[type.small, { padding: space.md }]}>{t('customer.statementLoading')}</Text>
          ) : ledgerError ? (
            <View style={{ padding: space.md }}>
              <Message tone="danger" text={ledgerError} />
              <Button title={t('common.retry')} kind="secondary" onPress={() => void loadLedger()} />
            </View>
          ) : !ledger || ledger.length === 0 ? (
            <EmptyState icon="document-text-outline" title={t('common.nothingYet')} />
          ) : (
            ledger.map((e, i) => (
              <Row
                key={e.id}
                left={`${LABEL[e.type]} · ${when(e.createdAt)}`}
                right={`${e.amount >= 0 ? '+' : '-'}${formatRs(Math.abs(e.amount))}`}
                color={e.amount >= 0 ? colors.danger : colors.ok}
                last={i === ledger.length - 1}
              />
            ))
          )}
        </Section>
      </ScrollView>
    </View>
  );
}
