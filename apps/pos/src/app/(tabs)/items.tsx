import { useMemo, useState } from 'react';
import { FlatList, Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import { formatRs } from '@retail-pos/core';
import { ProductImage } from '../../components/ProductImage';
import { Chip, EmptyState, IconButton, Ionicons, Pill, SearchBar, s } from '../../components/ui';
import { useApp } from '../../lib/app-state';
import { fill, useLang } from '../../lib/i18n';
import { unitLabel } from '../../lib/units';
import { colors, fonts, space, type } from '../../theme';

type StockFilter = 'all' | 'low' | 'out';

export default function Items() {
  const { core, tick } = useApp();
  const { t } = useLang();
  const [text, setText] = useState('');
  const [filter, setFilter] = useState<StockFilter>('all');
  const canManage = core.session.can('products.manage');
  const total = useMemo(() => core.cache.products().length, [core, tick]);
  const items = useMemo(() => {
    const q = text.trim().toLowerCase();
    return core.cache
      .products()
      .filter((p) => !q || p.name.toLowerCase().includes(q) || (p.barcode ?? '').includes(q))
      .filter((p) => {
        if (filter === 'all') return true;
        const onHand = core.shop.product(p.id)?.onHand ?? p.onHand;
        if (filter === 'out') return onHand <= 0;
        return onHand > 0 && p.reorderLevel !== undefined && onHand <= p.reorderLevel;
      })
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, 200);
  }, [core, text, filter, tick]);

  return (
    <View style={s.screen}>
      <View style={{ padding: space.md, flexDirection: 'row', gap: space.sm }}>
        <SearchBar placeholder={fill(t('items.searchPlaceholder'), { total })} value={text} onChangeText={setText} autoCorrect={false} />
        {canManage ? (
          <>
            <IconButton icon="scan-outline" label={t('items.stockCountLabel')} onPress={() => router.push({ pathname: '/scan', params: { mode: 'stock' } })} />
            <IconButton icon="add" label={t('common.newItemLabel')} tint={colors.primaryText} bg={colors.primary} onPress={() => router.push('/new-item')} />
          </>
        ) : null}
      </View>
      <View style={{ flexDirection: 'row', gap: space.sm, paddingHorizontal: space.md, paddingBottom: space.md }}>
        <Chip title={t('items.filterAll')} active={filter === 'all'} onPress={() => setFilter('all')} />
        <Chip title={t('items.filterLow')} active={filter === 'low'} onPress={() => setFilter('low')} />
        <Chip title={t('items.filterOut')} active={filter === 'out'} onPress={() => setFilter('out')} />
      </View>
      <FlatList
        data={items}
        keyExtractor={(p) => p.id}
        style={{ backgroundColor: colors.card, borderTopWidth: 1, borderTopColor: colors.line }}
        ItemSeparatorComponent={() => <View style={{ height: 1, backgroundColor: colors.line, marginLeft: space.lg }} />}
        ListEmptyComponent={
          total === 0 ? (
            <EmptyState icon="cloud-download-outline" title={t('common.noItemsYet')} hint={t('common.syncHint')} />
          ) : (
            <EmptyState icon="search" title={t('items.noneFound')} hint={t('items.spellingHint')} />
          )
        }
        renderItem={({ item }) => {
          const onHand = core.shop.product(item.id)?.onHand ?? item.onHand;
          const low = item.reorderLevel !== undefined && onHand <= item.reorderLevel;
          return (
            <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: colors.card }}>
              <Pressable
                disabled={!canManage}
                accessibilityLabel={fill(t('items.stockInLabel'), { name: item.name })}
                onPress={() => router.push({ pathname: '/stock-in', params: { productId: item.id } })}
                style={({ pressed }) => ({ flex: 1, paddingLeft: space.lg, paddingRight: canManage ? space.sm : space.lg, paddingVertical: space.md, flexDirection: 'row', alignItems: 'center', backgroundColor: pressed ? colors.greenSoft : colors.card })}
              >
                <View style={{ marginRight: space.md }}>
                  <ProductImage productId={item.id} name={item.name} size={46} />
                </View>
                <View style={{ flex: 1, paddingRight: space.md }}>
                  <Text style={type.body}>{item.name}</Text>
                  {item.barcode ? <Text style={[type.small, { marginTop: 2 }]}>{item.barcode}</Text> : null}
                </View>
                <View style={{ alignItems: 'flex-end', gap: 6 }}>
                  <Text style={[type.money, { fontSize: 16 }]}>{formatRs(item.salePrice)}</Text>
                  <Pill tone={onHand <= 0 ? 'danger' : low ? 'warn' : 'ok'} text={onHand <= 0 ? t('common.finished') : `${onHand} ${unitLabel(item.unit)}${low ? t('items.lowSuffix') : ''}`} />
                </View>
              </Pressable>
              {canManage ? (
                <Pressable accessibilityLabel={fill(t('items.editLabel'), { name: item.name })} onPress={() => router.push({ pathname: '/edit-item', params: { productId: item.id } })} hitSlop={6} style={{ paddingHorizontal: space.md, alignSelf: 'stretch', justifyContent: 'center' }}>
                  <Ionicons name="create-outline" size={22} color={colors.green} />
                </Pressable>
              ) : null}
            </View>
          );
        }}
      />
    </View>
  );
}
