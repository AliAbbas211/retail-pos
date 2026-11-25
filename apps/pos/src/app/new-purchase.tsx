import { useMemo, useRef, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { formatRs, isLooseUnit } from '@retail-pos/core';
import type { PaymentMethod, PurchaseLineInput } from '@retail-pos/sync-client';
import { parseQuantity, parseRupees } from '@retail-pos/pos-kit';
import { Button, Chip, Field, IconButton, Message, Row, SearchBar, Section, s } from '../components/ui';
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

const newPurchaseId = () => `pur-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

interface Line {
  productId: string;
  name: string;
  unit: string;
  qty: string;
  cost: string;
}

/** Record goods bought from a supplier: lines, discount, what was paid now. Owner and manager only; needs the internet. */
export default function NewPurchase() {
  const { core, refresh, syncNow } = useApp();
  const { lang, t } = useLang();
  const { supplierId, supplierName } = useLocalSearchParams<{ supplierId: string; supplierName?: string }>();

  const [search, setSearch] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [invoiceNo, setInvoiceNo] = useState('');
  const [discount, setDiscount] = useState('');
  const [paid, setPaid] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('CASH');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ purchaseNo: string; total: number; paid: number; credit: number }>();
  const purchaseId = useRef(newPurchaseId());

  const results = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return [];
    const already = new Set(lines.map((l) => l.productId));
    return core.cache
      .products()
      .filter((p) => !already.has(p.id) && (p.name.toLowerCase().includes(q) || (p.barcode ?? '').includes(q)))
      .slice(0, 6);
  }, [core, search, lines]);

  function addLine(p: { id: string; name: string; unit: string; costPrice: number }) {
    setLines((ls) => [...ls, { productId: p.id, name: p.name, unit: p.unit, qty: '1', cost: String(p.costPrice / 100) }]);
    setSearch('');
  }

  function removeLine(productId: string) {
    setLines((ls) => ls.filter((l) => l.productId !== productId));
  }

  function patchLine(productId: string, patch: Partial<Line>) {
    setLines((ls) => ls.map((l) => (l.productId === productId ? { ...l, ...patch } : l)));
  }

  const items: PurchaseLineInput[] = lines
    .map((l) => ({ productId: l.productId, quantity: parseQuantity(l.qty), unitCost: parseRupees(l.cost) }))
    .filter((l): l is PurchaseLineInput => l.quantity !== undefined && l.unitCost !== undefined);
  const linesOk = lines.length > 0 && items.length === lines.length;
  const discountPaisa = discount.trim() ? parseRupees(discount) : 0;
  const paidPaisa = paid.trim() ? parseRupees(paid) : 0;
  const numbersOk = discountPaisa !== undefined && paidPaisa !== undefined;

  const preview = useMemo(() => {
    if (!linesOk || !numbersOk) return undefined;
    try {
      return core.purchasing.preview(items, discountPaisa, paidPaisa);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    } catch {
      return undefined;
    }
  }, [core, linesOk, numbersOk, lines, discountPaisa, paidPaisa]);

  async function save() {
    if (!preview) return;
    setBusy(true);
    setError('');
    try {
      const made = await core.purchasing.createPurchase({
        clientId: purchaseId.current,
        supplierId: String(supplierId),
        items,
        ...(invoiceNo.trim() && { supplierInvoiceNo: invoiceNo.trim() }),
        ...(discountPaisa! > 0 && { discount: discountPaisa }),
        ...(paidPaisa! > 0 && { paid: paidPaisa, paymentMethod: method }),
        ...(note.trim() && { note: note.trim() }),
      });
      purchaseId.current = newPurchaseId();
      setDone({ purchaseNo: made.purchaseNo, total: made.total, paid: made.paid, credit: made.credit });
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
          <Text style={[type.heading, { marginBottom: space.xs }]}>{t('newPurchase.doneTitle')}</Text>
          <Text style={type.small}>{fill(t('newPurchase.doneNumber'), { no: done.purchaseNo })}</Text>
          <View style={{ marginTop: space.md }}>
            <Row left={t('common.total')} right={formatRs(done.total)} />
            {done.paid > 0 ? <Row left={t('common.paidNow')} right={formatRs(done.paid)} /> : null}
            <Row left={t('common.supplierOwed')} right={formatRs(done.credit)} bold last />
          </View>
        </View>
        <Button title={t('newPurchase.anotherPurchase')} icon="cart-outline" onPress={() => { setLines([]); setDiscount(''); setPaid(''); setInvoiceNo(''); setNote(''); setDone(undefined); }} />
        <View style={{ height: space.sm }} />
        <Button title={t('common.back')} kind="secondary" onPress={() => router.back()} />
      </View>
    );
  }

  return (
    <View style={s.screen}>
      <ScrollView contentContainerStyle={{ padding: space.md, paddingBottom: space.xl }} keyboardShouldPersistTaps="handled">
        {supplierName ? (
          <View style={{ backgroundColor: colors.green, borderRadius: radius.md, padding: space.md, marginBottom: space.md }}>
            <Text style={{ color: colors.onGreen, fontSize: 18, fontWeight: '700', fontFamily: fonts.bold }}>{fill(t('newPurchase.fromSupplier'), { name: supplierName })}</Text>
          </View>
        ) : null}

        <Section title={t('common.items')}>
          <View style={{ paddingTop: space.md }}>
            <SearchBar placeholder={t('home.searchPlaceholder')} value={search} onChangeText={setSearch} autoCorrect={false} />
            {results.map((p) => (
              <Button key={p.id} title={fill(t('newPurchase.lineOption'), { name: p.name, cost: formatRs(p.costPrice ?? 0) })} kind="ghost" icon="add-circle-outline" onPress={() => addLine({ ...p, costPrice: p.costPrice ?? 0 })} />
            ))}
          </View>
          {lines.map((l, idx) => (
            <View key={l.productId} style={{ paddingVertical: space.md, borderTopWidth: idx === 0 ? 0 : 1, borderTopColor: colors.line }}>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Text style={[type.body, { fontWeight: '600', fontFamily: fonts.semibold, flex: 1 }]}>{l.name}</Text>
                <IconButton icon="trash-outline" label={fill(t('newPurchase.removeLineLabel'), { name: l.name })} tint={colors.danger} onPress={() => removeLine(l.productId)} />
              </View>
              <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.sm }}>
                <View style={{ flex: 1 }}>
                  <Field label={fill(t('newPurchase.qtyLabel'), { unit: unitLabel(l.unit) })} value={l.qty} onChangeText={(txt) => patchLine(l.productId, { qty: txt })} keyboardType={isLooseUnit(l.unit as never) ? 'decimal-pad' : 'number-pad'} style={{ marginBottom: 0 }} />
                </View>
                <View style={{ flex: 1 }}>
                  <Field label={t('newPurchase.rateEach')} value={l.cost} onChangeText={(txt) => patchLine(l.productId, { cost: txt })} keyboardType="decimal-pad" style={{ marginBottom: 0 }} />
                </View>
              </View>
            </View>
          ))}
        </Section>

        {lines.length > 0 ? (
          <>
            <Section title={t('newPurchase.discountPaymentTitle')}>
              <View style={{ paddingTop: space.md }}>
                <Field label={t('newPurchase.billDiscountOptional')} value={discount} onChangeText={setDiscount} keyboardType="decimal-pad" placeholder="0" />
                <Field label={t('newPurchase.paidNowOptional')} value={paid} onChangeText={setPaid} keyboardType="decimal-pad" placeholder="0" />
                {paid.trim() ? (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginBottom: space.sm }}>
                    {METHODS.map((m) => (
                      <Chip key={m.id} title={m.label} active={method === m.id} onPress={() => setMethod(m.id)} />
                    ))}
                  </View>
                ) : null}
                <Field label={t('newPurchase.invoiceNoOptional')} value={invoiceNo} onChangeText={setInvoiceNo} />
                <Field label={t('common.noteOptional')} value={note} onChangeText={setNote} />
              </View>
            </Section>

            {preview ? (
              <Section title={t('common.hisaab')}>
                <Row left={t('common.subtotal')} right={formatRs(preview.subtotal)} />
                {preview.discount > 0 ? <Row left={t('common.discount')} right={`-${formatRs(preview.discount)}`} /> : null}
                <Row left={t('common.total')} right={formatRs(preview.total)} bold />
                {preview.paid > 0 ? <Row left={t('common.paidNow')} right={formatRs(preview.paid)} /> : null}
                <Row left={t('newPurchase.supplierOwedWillBe')} right={formatRs(preview.credit)} bold last />
              </Section>
            ) : null}
          </>
        ) : null}
      </ScrollView>
      <View style={{ padding: space.md, backgroundColor: colors.card, borderTopWidth: 1, borderTopColor: colors.line }}>
        {error ? <Message tone="danger" text={error} /> : null}
        <Button title={busy ? t('common.wait') : preview ? fill(t('newPurchase.submitPurchaseWithAmt'), { amt: formatRs(preview.total) }) : t('newPurchase.submitPurchase')} icon="checkmark-circle" disabled={busy || !preview} onPress={save} />
      </View>
    </View>
  );
}
