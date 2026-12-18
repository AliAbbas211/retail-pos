import { useCallback, useEffect, useState } from 'react';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { ActivityIndicator, Alert, ScrollView, Text, View } from 'react-native';
import { formatRs } from '@retail-pos/core';
import { OrderProgressTracker } from '../../../components/customer/OrderProgressTracker';
import { Button, Message, Pill, s } from '../../../components/ui';
import type { OrderView } from '../../../lib/customer/api';
import { useCustomerApp } from '../../../lib/customer/app-state';
import { fill, useLang } from '../../../lib/customer/i18n';
import { errorCode, say } from '../../../lib/customer/messages';
import { colors, fonts, space, type } from '../../../theme';

const STATUS_TONE: Record<OrderView['status'], 'neutral' | 'ok' | 'warn' | 'danger'> = {
  PENDING: 'warn',
  ACCEPTED: 'ok',
  READY: 'ok',
  COMPLETED: 'neutral',
  REJECTED: 'danger',
  CANCELLED: 'danger',
};

const CANCELLABLE: ReadonlyArray<OrderView['status']> = ['PENDING', 'ACCEPTED', 'READY'];
/** No point polling once the order has left the happy path -- staff won't move it again. */
const TERMINAL: ReadonlyArray<OrderView['status']> = ['COMPLETED', 'REJECTED', 'CANCELLED'];

export default function OrderDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { core, dispatch } = useCustomerApp();
  const { lang, t } = useLang();
  const [order, setOrder] = useState<OrderView>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    core.api
      .getOrder(id)
      .then(setOrder)
      .catch((e) => setError(say(errorCode(e), lang)));
  }, [core, id, lang]);

  useFocusEffect(load);

  // While staff may still be acting on it, quietly re-check every 12s so the tracker above moves
  // on its own -- no GPS or live location, just the shop's own workflow status refreshed often
  // enough to feel live. Stops once the order reaches a terminal status (nothing left to change).
  useEffect(() => {
    if (!order || TERMINAL.includes(order.status)) return;
    const timer = setInterval(load, 12000);
    return () => clearInterval(timer);
  }, [order, load]);

  async function cancel() {
    setBusy(true);
    try {
      const updated = await core.api.cancelOrder(id);
      setOrder(updated);
    } catch (e) {
      setError(say(errorCode(e), lang));
    } finally {
      setBusy(false);
    }
  }

  function confirmCancel() {
    Alert.alert(t('orders.cancelConfirm'), undefined, [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('orders.cancel'), style: 'destructive', onPress: () => void cancel() },
    ]);
  }

  /** Puts the same items back in the cart (merged with whatever's already there) and jumps
   * straight to checkout -- a product deleted/renamed since this order just won't add. */
  function reorder() {
    if (!order) return;
    for (const line of order.lines) dispatch({ type: 'add', productId: line.productId, quantity: line.quantity });
    router.push('/cart');
  }

  if (!order) {
    return (
      <View style={[s.screen, { alignItems: 'center', justifyContent: 'center' }]}>
        {error ? <Message tone="danger" text={error} /> : <ActivityIndicator color={colors.primary} />}
      </View>
    );
  }

  return (
    <ScrollView style={s.screen} contentContainerStyle={{ padding: space.lg }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: space.xs }}>
        <Text style={type.title}>{order.orderNo}</Text>
        <Pill tone={STATUS_TONE[order.status]} text={t(`orders.status.${order.status}`)} />
      </View>
      <Text style={[type.small, { marginBottom: space.lg }]}>{fill(t('orders.placedOn'), { date: new Date(order.createdAt).toLocaleString() })}</Text>

      <OrderProgressTracker
        status={order.status}
        labels={{ PLACED: t('orders.step.placed'), ACCEPTED: t('orders.step.accepted'), READY: t('orders.step.ready'), COMPLETED: t('orders.step.completed') }}
      />
      {order.status === 'PENDING' || order.status === 'ACCEPTED' ? (
        <View style={{ backgroundColor: colors.greenSoft, borderRadius: 12, padding: space.sm, marginBottom: space.lg }}>
          <Text style={[type.small, { color: colors.text }]}>{t('orders.etaBanner')}</Text>
        </View>
      ) : null}

      <View style={{ backgroundColor: colors.card, borderRadius: 14, borderWidth: 1, borderColor: colors.line, padding: space.lg, marginBottom: space.lg }}>
        {order.lines.map((line, i) => (
          <View key={`${line.productId}-${i}`} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6 }}>
            <Text style={type.body}>{`${line.name} × ${line.quantity}`}</Text>
            <Text style={[type.money, { fontSize: 15 }]}>{formatRs(line.lineTotal)}</Text>
          </View>
        ))}
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingTop: space.sm, marginTop: space.sm, borderTopWidth: 1, borderTopColor: colors.line }}>
          <Text style={[type.heading, { fontFamily: fonts.bold }]}>{t('common.total')}</Text>
          <Text style={[type.money, { fontSize: 18 }]}>{formatRs(order.subtotal)}</Text>
        </View>
      </View>

      {order.note ? <Text style={[type.small, { marginBottom: space.lg }]}>{order.note}</Text> : null}
      {error ? <Message tone="danger" text={error} /> : null}
      <Button title={t('orders.reorder')} kind="secondary" onPress={reorder} style={{ marginBottom: space.sm }} />
      {CANCELLABLE.includes(order.status) ? <Button title={busy ? t('common.wait') : t('orders.cancel')} kind="danger" onPress={confirmCancel} disabled={busy} /> : null}
    </ScrollView>
  );
}
