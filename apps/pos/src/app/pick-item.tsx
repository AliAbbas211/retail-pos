import { useMemo, useState } from 'react';
import { FlatList, Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import { formatRs } from '@retail-pos/core';
import { ProductImage } from '../components/ProductImage';
import { Button, EmptyState, SearchBar, s } from '../components/ui';
import { useApp } from '../lib/app-state';
import { fill, useLang } from '../lib/i18n';
import { unitLabel } from '../lib/units';
import { colors, fonts, radius, space, type } from '../theme';

/** Browse or search every item and tap to put it in the bill. Stays open so several items can be added one after the other. */
export default function PickItem() {
  const { core, cart, dispatch, tick } = useApp();
  const { t } = useLang();
  const [text, setText] = useState('');
  const items = useMemo(() => {
    void tick;
    const q = text.trim().toLowerCase();
    return core.cache
      .products()
      .filter((p) => !q || p.name.toLowerCase().includes(q) || (p.barcode ?? '').includes(q))
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, 200);
  }, [core, text, tick]);
  const inCart = (id: string) => cart.lines.find((l) => l.productId === id)?.quantity ?? 0;
  const count = cart.lines.length;

  return (
    <View style={s.screen}>
      <View style={{ padding: space.md, flexDirection: 'row' }}>
        <SearchBar autoFocus placeholder={t('home.searchPlaceholder')} value={text} onChangeText={setText} autoCorrect={false} />
      </View>
      <FlatList
        data={items}
        keyExtractor={(p) => p.id}
        keyboardShouldPersistTaps="handled"
        style={{ backgroundColor: colors.card, borderTopWidth: 1, borderTopColor: colors.line }}
        ItemSeparatorComponent={() => <View style={{ height: 1, backgroundColor: colors.line, marginLeft: space.lg }} />}
        ListEmptyComponent={<EmptyState icon="search" title={t('home.noResultsTitle')} hint={t('pickItem.noneFoundHint')} />}
        renderItem={({ item }) => {
          const n = inCart(item.id);
          const stock = core.shop.product(item.id)?.onHand ?? item.onHand;
          return (
            <Pressable accessibilityLabel={fill(t('pickItem.addToBillLabel'), { name: item.name })} onPress={() => dispatch({ type: 'add', productId: item.id })} style={({ pressed }) => ({ paddingHorizontal: space.lg, paddingVertical: space.md, flexDirection: 'row', alignItems: 'center', backgroundColor: pressed || n > 0 ? colors.greenSoft : colors.card })}>
              <View style={{ marginRight: space.md }}>
                <ProductImage productId={item.id} name={item.name} size={42} />
              </View>
              <View style={{ flex: 1, paddingRight: space.md }}>
                <Text style={type.body}>{item.name}</Text>
                <Text style={{ fontSize: 13, color: stock <= 0 ? colors.danger : colors.muted }}>{stock <= 0 ? t('common.outOfStock') : fill(t('home.stockAvailable'), { stock, unit: unitLabel(item.unit) })}</Text>
              </View>
              <Text style={[type.money, { fontSize: 16, marginRight: n > 0 ? space.sm : 0 }]}>{formatRs(item.salePrice)}</Text>
              {n > 0 ? (
                <View style={{ minWidth: 28, height: 28, paddingHorizontal: 6, borderRadius: radius.pill, backgroundColor: colors.green, alignItems: 'center', justifyContent: 'center' }}>
                  <Text style={{ color: colors.onGreen, fontWeight: '700', fontFamily: fonts.bold, fontSize: 13 }}>{n}</Text>
                </View>
              ) : null}
            </Pressable>
          );
        }}
      />
      <View style={{ padding: space.md, backgroundColor: colors.card, borderTopWidth: 1, borderTopColor: colors.line }}>
        <Button title={count > 0 ? fill(t('pickItem.doneWithCount'), { count }) : t('common.back')} icon="checkmark-circle" onPress={() => router.back()} />
      </View>
    </View>
  );
}
