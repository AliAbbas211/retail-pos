import { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { parseQuantity } from '@retail-pos/pos-kit';
import { Button, Chip, Field, Message, s } from '../components/ui';
import { useApp } from '../lib/app-state';
import { fill, useLang } from '../lib/i18n';
import { errorCode, say } from '../lib/messages';
import { unitLabel } from '../lib/units';
import { colors, fonts, space, type } from '../theme';

const QUICK = [1, 5, 10, 12, 24];

/** Stock that came in (a delivery, or counting the shelf). Owner and manager only; needs the internet. */
export default function StockIn() {
  const { core, refresh } = useApp();
  const { lang, t } = useLang();
  const { productId, then } = useLocalSearchParams<{ productId?: string; then?: string }>();
  const product = productId ? core.cache.product(productId) : undefined;
  const [qty, setQty] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const amount = qty.trim() ? parseQuantity(qty) : undefined;
  const ready = amount !== undefined && amount > 0;
  const shown = product ? (core.shop.product(product.id)?.onHand ?? product.onHand) : 0;

  if (!product || !core.session.can('products.manage')) {
    return (
      <View style={[s.screen, s.pad]}>
        <Message tone="warn" text={product ? say('NOT_ALLOWED', lang) : say('PRODUCT_NOT_FOUND', lang)} />
        <Button title={t('common.back')} kind="secondary" onPress={() => router.back()} />
      </View>
    );
  }

  function leave() {
    if (then === 'scan') router.replace({ pathname: '/scan', params: { mode: 'stock' } });
    else router.back();
  }

  async function save() {
    if (!ready || amount === undefined || !product) return;
    setBusy(true);
    setError('');
    try {
      await core.catalog.receiveStock(product.id, amount);
      refresh();
      leave();
    } catch (e) {
      setError(say(errorCode(e), lang));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={s.screen}>
      <ScrollView contentContainerStyle={{ padding: space.lg }} keyboardShouldPersistTaps="handled">
        <Text style={type.title}>{product.name}</Text>
        <Text style={[type.small, { marginTop: 4, marginBottom: space.lg }]}>
          {fill(t('stockIn.currentStock'), { shown, unit: unitLabel(product.unit) })}
        </Text>
        <Field label={fill(t('stockIn.howMuchArrivedLabel'), { unit: unitLabel(product.unit) })} value={qty} onChangeText={setQty} keyboardType="decimal-pad" autoFocus onSubmitEditing={save} />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
          {QUICK.map((n) => (
            <Chip key={n} title={`+${n}`} active={amount === n} onPress={() => setQty(String(n))} />
          ))}
        </View>
        {ready && amount !== undefined ? (
          <Text style={[type.small, { marginTop: space.sm, fontWeight: '600', fontFamily: fonts.semibold, color: colors.ok }]}>
            {fill(t('stockIn.stockAfter'), { n: Math.round((shown + amount) * 1000) / 1000, unit: unitLabel(product.unit) })}
          </Text>
        ) : null}
      </ScrollView>
      <View style={{ padding: space.md, gap: space.sm, backgroundColor: colors.card, borderTopWidth: 1, borderTopColor: colors.line }}>
        {error ? <Message tone="danger" text={error} /> : null}
        <Button title={busy ? t('common.wait') : t('stockIn.saveButton')} icon="checkmark-circle" disabled={busy || !ready} onPress={save} />
        {then === 'scan' ? <Button title={t('stockIn.skipNextScan')} kind="ghost" onPress={leave} /> : null}
      </View>
    </View>
  );
}
