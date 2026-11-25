import { useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { router } from 'expo-router';
import { discountExceedsCashierLimit, formatRs, maxRedeemablePoints, pointsToValue, type Discount } from '@retail-pos/core';
import type { PaymentMethod } from '@retail-pos/sync-client';
import { buildReceipt, parseRupees, planPayment, toQuoteInput } from '@retail-pos/pos-kit';
import { Avatar, Button, Chip, EmptyState, Field, Message, Pill, Row, Section, SearchBar, s, type IconName } from '../components/ui';
import { useApp } from '../lib/app-state';
import { fill, useLang } from '../lib/i18n';
import { errorCode, say } from '../lib/messages';
import { colors, fonts, space, type } from '../theme';

const METHODS: Array<{ id: PaymentMethod; label: string; icon: IconName }> = [
  { id: 'CASH', label: 'Cash', icon: 'cash-outline' },
  { id: 'CARD', label: 'Card', icon: 'card-outline' },
  { id: 'EASYPAISA', label: 'Easypaisa', icon: 'phone-portrait-outline' },
  { id: 'JAZZCASH', label: 'JazzCash', icon: 'phone-portrait-outline' },
  { id: 'BANK_TRANSFER', label: 'Bank', icon: 'business-outline' },
];

/** Notes a customer is likely to hand over: the exact bill, then the next round amounts above it. */
function cashSuggestions(net: number): number[] {
  const roundUp = (step: number) => Math.ceil(net / step) * step;
  const all = [net, roundUp(10000), roundUp(50000), roundUp(100000), roundUp(500000)];
  return [...new Set(all)].filter((n) => n >= net).slice(0, 4);
}

export default function Checkout() {
  const { core, cart, dispatch, tick, setReceipt, syncNow } = useApp();
  const { lang, t } = useLang();
  void tick;
  const user = core.session.user();
  const canDiscount = core.session.can('discount.give');

  const [method, setMethod] = useState<PaymentMethod>('CASH');
  const [received, setReceived] = useState('');
  const [discKind, setDiscKind] = useState<'fixed' | 'percent'>('fixed');
  const [discText, setDiscText] = useState('');
  const [customerText, setCustomerText] = useState('');
  const [redeemText, setRedeemText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const billDiscount: Discount | undefined = useMemo(() => {
    if (!discText.trim()) return undefined;
    if (discKind === 'percent') {
      const v = Number(discText);
      return Number.isFinite(v) && v > 0 ? { type: 'percent', value: v } : undefined;
    }
    const paisa = parseRupees(discText);
    return paisa ? { type: 'fixed', value: paisa } : undefined;
  }, [discText, discKind]);

  const input = useMemo(() => ({ ...toQuoteInput(cart), ...(billDiscount && { billDiscount }) }), [cart, billDiscount]);
  const quote = useMemo(() => {
    try {
      return core.shop.quote(input);
    } catch {
      return undefined;
    }
  }, [core, input, tick]);

  const customer = cart.customerId ? core.shop.customer(cart.customerId) : undefined;
  const matches = useMemo(() => {
    const q = customerText.trim().toLowerCase();
    if (!q) return [];
    return core.cache.customers().filter((c) => c.name.toLowerCase().includes(q) || c.phone.includes(q)).slice(0, 5);
  }, [core, customerText]);

  if (!quote) {
    return (
      <View style={s.screen}>
        <EmptyState icon="receipt-outline" title={t('checkout.emptyCartTitle')} hint={t('checkout.emptyCartHint')}>
          <View style={{ height: space.lg }} />
          <Button title={t('checkout.backToBill')} onPress={() => router.back()} />
        </EmptyState>
      </View>
    );
  }

  const loyaltyConfig = core.cache.loyalty();
  const maxPoints = customer ? maxRedeemablePoints(customer.points, quote.netTotal, loyaltyConfig) : 0;
  const redeemPoints = Math.min(maxPoints, Math.max(0, Math.floor(Number(redeemText) || 0)));
  const redeemValue = pointsToValue(redeemPoints, loyaltyConfig);

  const net = quote.netTotal - redeemValue;
  const receivedPaisa = received.trim() ? parseRupees(received) : undefined;
  const plan =
    received.trim() && receivedPaisa === undefined
      ? ({ ok: false, error: 'AMOUNT_INVALID' } as const)
      : planPayment({ netTotal: net, method, ...(receivedPaisa !== undefined && { received: receivedPaisa }), customerSelected: !!customer });

  const isCashier = user?.role === 'CASHIER';
  const maxPercent = user?.maxDiscountPercent ?? 0;
  const lineOver = isCashier && quote.lines.some((l) => l.discountAmount > 0 && discountExceedsCashierLimit({ type: 'fixed', value: l.discountAmount }, l.gross, maxPercent));
  const overLimit = lineOver || (isCashier && !!billDiscount && discountExceedsCashierLimit(billDiscount, quote.afterItemDiscount, maxPercent));
  const problem = overLimit ? fill(t('checkout.discountLimitExceededWithPercent'), { msg: say('DISCOUNT_LIMIT_EXCEEDED', lang), percent: user?.maxDiscountPercent ?? 0 }) : !plan.ok ? say(plan.error, lang) : '';
  const items = cart.lines.reduce((a, l) => a + l.quantity, 0);

  async function confirm() {
    if (!plan.ok || !quote || problem) return;
    setBusy(true);
    setError('');
    try {
      let clientId: string;
      let receiptNo: string | undefined;
      let udhaarBalance: number | undefined;
      let loyalty: { redeemed: number; redeemedAmount: number; earned: number } | undefined;
      if (redeemPoints > 0 && customer) {
        // Spends real points: this can never sit in the offline queue, so it goes straight to the server.
        const sold = await core.directSale.sell({ ...input, customerId: customer.id, payments: plan.payments, creditAmount: plan.credit, redeemPoints });
        clientId = sold.clientId;
        receiptNo = sold.receiptNo;
        udhaarBalance = sold.udhaarBalance;
        loyalty = { redeemed: sold.loyaltyRedeemed ?? redeemPoints, redeemedAmount: sold.loyaltyRedeemedAmount ?? redeemValue, earned: sold.loyaltyEarned ?? 0 };
      } else {
        const sold = await core.shop.sell({ ...input, ...(customer && { customerId: customer.id }), payments: plan.payments, creditAmount: plan.credit });
        clientId = sold.clientId;
      }
      const after = customer ? (udhaarBalance ?? core.shop.customer(customer.id)?.udhaarBalance) : undefined;
      setReceipt(
        buildReceipt({
          profile: core.profile,
          cashier: user?.name ?? '',
          clientId,
          soldAt: new Date().toISOString(),
          quote,
          ...(customer && { customerName: customer.name, customerPhone: customer.phone }),
          payments: plan.payments,
          credit: plan.credit,
          ...(plan.change > 0 && receivedPaisa !== undefined && { tendered: receivedPaisa, change: plan.change }),
          ...(after !== undefined && { udhaarAfter: after }),
          ...(receiptNo && { receiptNo }),
          ...(loyalty && { loyalty }),
        }),
      );
      dispatch({ type: 'clear' });
      void syncNow();
      router.replace('/receipt');
    } catch (e) {
      setError(say(errorCode(e), lang));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={s.screen}>
      <ScrollView contentContainerStyle={{ paddingBottom: space.xl }} keyboardShouldPersistTaps="handled">
        <View style={{ backgroundColor: colors.green, paddingHorizontal: space.lg, paddingBottom: space.xl, paddingTop: space.sm }}>
          <Text style={{ color: colors.onGreenMuted, fontSize: 14 }}>{fill(t('checkout.billTotalLabel'), { items })}</Text>
          <Text style={[type.money, { color: colors.onGreen, fontSize: 44, lineHeight: 52 }]}>{formatRs(net)}</Text>
          {quote.subtotal !== net ? <Text style={{ color: colors.onGreenMuted, fontSize: 14 }}>{fill(t('checkout.discountFromSubtotal'), { sub: formatRs(quote.subtotal), off: formatRs(quote.subtotal - net) })}</Text> : null}
        </View>

        <View style={{ padding: space.md }}>
          <Section title={t('checkout.paymentSectionTitle')}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', paddingTop: space.md }}>
              {METHODS.map((m) => (
                <Chip key={m.id} title={m.label} icon={m.icon} active={method === m.id} onPress={() => setMethod(m.id)} />
              ))}
            </View>
            {method === 'CASH' ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginBottom: space.sm }}>
                {cashSuggestions(net).map((n) => (
                  <Pressable key={n} onPress={() => setReceived(n === net ? '' : String(n / 100))} style={{ paddingVertical: 10, paddingHorizontal: space.md, borderRadius: 10, backgroundColor: colors.greenSoft, marginRight: space.sm, marginBottom: space.sm }}>
                    <Text style={[type.money, { color: colors.green, fontSize: 15 }]}>{n === net ? t('checkout.fullBill') : formatRs(n)}</Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
            <Field label={t('checkout.receivedLabel')} value={received} onChangeText={setReceived} keyboardType="decimal-pad" placeholder={formatRs(net).replace('Rs. ', '')} hint={t('checkout.receivedHint')} style={{ marginBottom: 0 }} />
          </Section>

          {plan.ok && plan.change > 0 ? (
            <View style={{ backgroundColor: colors.okSoft, borderRadius: 14, padding: space.lg, marginBottom: space.lg }}>
              <Text style={{ color: colors.ok, fontSize: 14, fontWeight: '600', fontFamily: fonts.semibold }}>{t('checkout.changeDue')}</Text>
              <Text style={[type.money, { color: colors.ok, fontSize: 32 }]}>{formatRs(plan.change)}</Text>
            </View>
          ) : null}
          {plan.ok && plan.credit > 0 ? (
            <View style={{ backgroundColor: colors.warnSoft, borderRadius: 14, padding: space.lg, marginBottom: space.lg }}>
              <Text style={{ color: colors.warn, fontSize: 14, fontWeight: '600', fontFamily: fonts.semibold }}>{t('checkout.creditNote')}</Text>
              <Text style={[type.money, { color: colors.warn, fontSize: 32 }]}>{formatRs(plan.credit)}</Text>
            </View>
          ) : null}
          {problem ? <Message tone="danger" text={problem} /> : null}

          <Section title={t('common.customer')} footer={t('checkout.customerFooter')}>
            {customer ? (
              <View>
                <View style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: space.md }}>
                  <Avatar name={customer.name} />
                  <View style={{ flex: 1 }}>
                    <Text style={[type.body, { fontWeight: '700', fontFamily: fonts.bold }]}>{customer.name}</Text>
                    <Text style={type.small}>{customer.phone}</Text>
                  </View>
                  <Button title={t('common.remove')} kind="ghost" small onPress={() => { dispatch({ type: 'setCustomer', customerId: undefined }); setRedeemText(''); }} />
                </View>
                <Row left={t('checkout.priorCredit')} right={formatRs(customer.udhaarBalance)} color={customer.udhaarBalance > 0 ? colors.danger : undefined} last={customer.creditLimit === undefined} />
                {customer.creditLimit !== undefined ? <Row left={t('checkout.creditLimit')} right={formatRs(customer.creditLimit)} last /> : null}
              </View>
            ) : (
              <View style={{ paddingVertical: space.md }}>
                <SearchBar placeholder={t('checkout.customerSearchPlaceholder')} value={customerText} onChangeText={setCustomerText} />
                {matches.map((c) => (
                  <Pressable key={c.id} onPress={() => { dispatch({ type: 'setCustomer', customerId: c.id }); setCustomerText(''); }} style={{ flexDirection: 'row', alignItems: 'center', paddingTop: space.md }}>
                    <Avatar name={c.name} />
                    <View style={{ flex: 1 }}>
                      <Text style={[type.body, { fontWeight: '600', fontFamily: fonts.semibold }]}>{c.name}</Text>
                      <Text style={type.small}>{c.phone}</Text>
                    </View>
                    {c.udhaarBalance > 0 ? <Pill tone="warn" text={fill(t('checkout.customerOwes'), { amt: formatRs(c.udhaarBalance) })} /> : null}
                  </Pressable>
                ))}
                {customerText.trim() && matches.length === 0 ? <Text style={[type.small, { marginTop: space.sm }]}>{t('checkout.noCustomerFound')}</Text> : null}
                <View style={{ marginTop: space.md }}>
                  <Button title={customerText.trim() ? fill(t('checkout.createCustomerNamed'), { name: customerText.trim() }) : t('common.createCustomer')} icon="person-add-outline" kind="secondary" onPress={() => router.push({ pathname: '/new-customer', params: { search: customerText, forBill: '1' } })} />
                </View>
              </View>
            )}
          </Section>

          {customer && maxPoints > 0 ? (
            <Section title={t('checkout.loyaltyTitle')} footer={fill(t('checkout.loyaltyFooter'), { points: customer.points })}>
              <Field value={redeemText} onChangeText={setRedeemText} keyboardType="number-pad" placeholder="0" hint={fill(t('checkout.loyaltyMaxHint'), { max: maxPoints, value: formatRs(pointsToValue(maxPoints, loyaltyConfig)) })} style={{ marginBottom: 0 }} />
              {redeemPoints > 0 ? <Text style={[type.small, { color: colors.ok, marginTop: space.sm }]}>{fill(t('checkout.loyaltyApplied'), { points: redeemPoints, amt: formatRs(redeemValue) })}</Text> : null}
            </Section>
          ) : null}

          {canDiscount ? (
            <Section title={t('checkout.billDiscountTitle')}>
              <View style={{ flexDirection: 'row', paddingTop: space.md }}>
                <Chip title="Rs" active={discKind === 'fixed'} onPress={() => setDiscKind('fixed')} />
                <Chip title="%" active={discKind === 'percent'} onPress={() => setDiscKind('percent')} />
              </View>
              <Field value={discText} onChangeText={setDiscText} keyboardType="decimal-pad" placeholder={discKind === 'fixed' ? t('common.howManyRupeesShort') : t('common.howManyPercent')} />
            </Section>
          ) : null}

          {quote.stockWarnings.length > 0 ? <Message tone="warn" text={t('checkout.stockWarning')} /> : null}
          {error ? <Message tone="danger" text={error} /> : null}
        </View>
      </ScrollView>

      <View style={{ padding: space.md, backgroundColor: colors.card, borderTopWidth: 1, borderTopColor: colors.line }}>
        <Button title={busy ? (redeemPoints > 0 ? t('checkout.redeemingPoints') : t('common.wait')) : fill(t('checkout.confirmButton'), { amt: formatRs(net) })} icon="checkmark-circle" disabled={busy || !!problem} onPress={confirm} />
      </View>
    </View>
  );
}
