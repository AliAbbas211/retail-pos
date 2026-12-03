import { useCallback, useState } from 'react';
import { router, useFocusEffect } from 'expo-router';
import { ActivityIndicator, FlatList, Pressable, Text, View } from 'react-native';
import { formatRs } from '@retail-pos/core';
import { EmptyState, Pill, s } from '../../../components/ui';
import type { OrderView } from '../../../lib/customer/api';
import { useCustomerApp } from '../../../lib/customer/app-state';
import { fill, useLang } from '../../../lib/customer/i18n';
import { errorCode, say } from '../../../lib/customer/messages';
import { colors, space, type } from '../../../theme';

const STATUS_TONE: Record<OrderView['status'], 'neutral' | 'ok' | 'warn' | 'danger'> = {
  PENDING: 'warn',
  ACCEPTED: 'ok',
  READY: 'ok',
  COMPLETED: 'neutral',
  REJECTED: 'danger',
  CANCELLED: 'danger',
};

export default function Orders() {
  const { core, tick } = useCustomerApp();
  const { lang, t } = useLang();
  const [orders, setOrders] = useState<OrderView[]>();
  const [error, setError] = useState('');

  const load = useCallback(() => {
    core.api
      .listMyOrders()
      .then(setOrders)
      .catch((e) => setError(say(errorCode(e), lang)));
  }, [core, lang]);

  useFocusEffect(load);
  void tick;

  return (
    <View style={s.screen}>
      {orders === undefined && !error ? (
        <ActivityIndicator style={{ marginTop: space.xxl }} color={colors.primary} />
      ) : (
        <FlatList
          data={orders ?? []}
          keyExtractor={(o) => o.id}
          style={{ backgroundColor: colors.card, borderTopWidth: 1, borderTopColor: colors.line }}
          ItemSeparatorComponent={() => <View style={{ height: 1, backgroundColor: colors.line, marginLeft: space.lg }} />}
          ListEmptyComponent={<EmptyState icon="receipt-outline" title={error || t('orders.empty')} hint={error ? undefined : t('orders.emptyHint')} />}
          renderItem={({ item }) => (
            <Pressable
              onPress={() => router.push({ pathname: '/order/[id]', params: { id: item.id } })}
              style={({ pressed }) => ({ paddingHorizontal: space.lg, paddingVertical: space.md, backgroundColor: pressed ? colors.greenSoft : colors.card })}
            >
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text style={type.heading}>{item.orderNo}</Text>
                <Pill tone={STATUS_TONE[item.status]} text={t(`orders.status.${item.status}`)} />
              </View>
              <Text style={[type.small, { marginTop: 4 }]}>{fill(t('orders.placedOn'), { date: new Date(item.createdAt).toLocaleString() })}</Text>
              <Text style={[type.money, { fontSize: 16, marginTop: 6 }]}>{formatRs(item.subtotal)}</Text>
            </Pressable>
          )}
        />
      )}
    </View>
  );
}
