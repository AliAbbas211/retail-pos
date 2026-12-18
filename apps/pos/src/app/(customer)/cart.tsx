import { useEffect, useMemo, useState } from 'react';
import { router } from 'expo-router';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { formatRs } from '@retail-pos/core';
import { ProductImage } from '../../components/customer/ProductImage';
import { Button, Chip, EmptyState, Field, Ionicons, Message, s } from '../../components/ui';
import type { CustomerProduct } from '../../lib/customer/api';
import { useCustomerApp } from '../../lib/customer/app-state';
import { useLang } from '../../lib/customer/i18n';
import { errorCode, say } from '../../lib/customer/messages';
import { buildOrderNote, type FulfillmentMethod } from '../../lib/customer/order-note';
import { colors, fonts, space, type } from '../../theme';

function newClientId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export default function Cart() {
  const { core, cart, dispatch } = useCustomerApp();
  const { lang, t } = useLang();
  const [products, setProducts] = useState<Record<string, CustomerProduct>>({});
  const [note, setNote] = useState('');
  const [fulfillment, setFulfillment] = useState<FulfillmentMethod>('DELIVERY');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const ids = cart.lines.map((l) => l.productId);
  useEffect(() => {
    const missing = ids.filter((id) => !products[id]);
    if (missing.length === 0) return;
    Promise.all(missing.map((id) => core.api.getProduct(id).then((p) => [id, p] as const).catch(() => undefined))).then((pairs) => {
      setProducts((prev) => {
        const next = { ...prev };
        for (const pair of pairs) if (pair) next[pair[0]] = pair[1];
        return next;
      });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids.join(',')]);

  const subtotal = useMemo(
    () => cart.lines.reduce((sum, l) => sum + (products[l.productId] ? Math.round(products[l.productId]!.salePrice * l.quantity) : 0), 0),
    [cart.lines, products],
  );

  async function placeOrder() {
    setError('');
    setBusy(true);
    try {
      const fulfillmentLabel = t(fulfillment === 'DELIVERY' ? 'cart.delivery' : 'cart.pickup');
      const order = await core.api.placeOrder({
        clientId: newClientId(),
        items: cart.lines.map((l) => ({ productId: l.productId, quantity: l.quantity })),
        note: buildOrderNote(fulfillmentLabel, note),
      });
      dispatch({ type: 'clear' });
      router.replace({ pathname: '/order/[id]', params: { id: order.id } });
    } catch (e) {
      setError(say(errorCode(e), lang));
    } finally {
      setBusy(false);
    }
  }

  if (cart.lines.length === 0) {
    return (
      <View style={s.screen}>
        <EmptyState icon="bag-outline" title={t('cart.empty')} hint={t('cart.emptyHint')}>
          <Button title={t('tabs.shop')} onPress={() => router.replace('/')} style={{ marginTop: space.lg }} />
        </EmptyState>
      </View>
    );
  }

  return (
    <View style={s.screen}>
      <ScrollView contentContainerStyle={{ padding: space.lg }}>
        {cart.lines.map((line) => {
          const p = products[line.productId];
          return (
            <View key={line.productId} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: space.md, borderBottomWidth: 1, borderBottomColor: colors.line }}>
              <View style={{ marginRight: space.md }}>
                <ProductImage productId={line.productId} name={p?.name ?? ''} imageVersion={p?.imageVersion} size={40} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={type.body}>{p?.name ?? '…'}</Text>
                <Text style={[type.small, { marginTop: 2 }]}>{p ? `${formatRs(p.salePrice)} × ${line.quantity}` : ''}</Text>
              </View>
              <Text style={[type.money, { fontSize: 16, marginRight: space.md }]}>{p ? formatRs(Math.round(p.salePrice * line.quantity)) : ''}</Text>
              <Pressable accessibilityLabel={t('cart.remove')} onPress={() => dispatch({ type: 'remove', productId: line.productId })} hitSlop={8}>
                <Ionicons name="trash-outline" size={20} color={colors.danger} />
              </Pressable>
            </View>
          );
        })}
        <Text style={[type.small, { marginTop: space.md, marginBottom: space.sm }]}>{t('cart.fulfillment')}</Text>
        <View style={{ flexDirection: 'row', gap: space.sm, marginBottom: space.md }}>
          <Chip title={t('cart.delivery')} active={fulfillment === 'DELIVERY'} onPress={() => setFulfillment('DELIVERY')} icon="bicycle-outline" />
          <Chip title={t('cart.pickup')} active={fulfillment === 'PICKUP'} onPress={() => setFulfillment('PICKUP')} icon="storefront-outline" />
        </View>
        <Field label={t('cart.noteOptional')} value={note} onChangeText={setNote} multiline style={{ minHeight: 60, textAlignVertical: 'top' }} />
      </ScrollView>
      <View style={{ padding: space.lg, borderTopWidth: 1, borderTopColor: colors.line, backgroundColor: colors.card }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: space.md }}>
          <Text style={[type.heading, { fontFamily: fonts.bold }]}>{t('common.total')}</Text>
          <Text style={[type.money, { fontSize: 20 }]}>{formatRs(subtotal)}</Text>
        </View>
        {error ? <Message tone="danger" text={error} /> : null}
        <Button title={busy ? t('cart.placing') : t('cart.placeOrder')} onPress={placeOrder} disabled={busy} />
      </View>
    </View>
  );
}
