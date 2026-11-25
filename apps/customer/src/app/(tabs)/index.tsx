import { useCallback, useEffect, useState } from 'react';
import { router, useFocusEffect } from 'expo-router';
import { ActivityIndicator, FlatList, Pressable, Text, View } from 'react-native';
import { formatRs } from '@retail-pos/core';
import { ProductImage } from '../../components/ProductImage';
import { EmptyState, Pill, SearchBar, s } from '../../components/ui';
import type { CustomerProduct } from '../../lib/api';
import { useApp } from '../../lib/app-state';
import { useLang } from '../../lib/i18n';
import { errorCode, say } from '../../lib/messages';
import { colors, space, type } from '../../theme';

export default function Shop() {
  const { core } = useApp();
  const { lang, t } = useLang();
  const [text, setText] = useState('');
  const [items, setItems] = useState<CustomerProduct[]>();
  const [error, setError] = useState('');

  const load = useCallback(() => {
    core.api
      .listCatalog()
      .then(setItems)
      .catch((e) => setError(say(errorCode(e), lang)));
  }, [core, lang]);

  useEffect(load, [load]);
  useFocusEffect(load);

  const filtered = (items ?? []).filter((p) => !text.trim() || p.name.toLowerCase().includes(text.trim().toLowerCase()));

  return (
    <View style={s.screen}>
      <View style={{ padding: space.md }}>
        <SearchBar placeholder={t('catalog.search')} value={text} onChangeText={setText} autoCorrect={false} />
      </View>
      {items === undefined && !error ? (
        <ActivityIndicator style={{ marginTop: space.xxl }} color={colors.primary} />
      ) : (
        <FlatList
          data={filtered}
          keyExtractor={(p) => p.id}
          style={{ backgroundColor: colors.card, borderTopWidth: 1, borderTopColor: colors.line }}
          ItemSeparatorComponent={() => <View style={{ height: 1, backgroundColor: colors.line, marginLeft: space.lg }} />}
          ListEmptyComponent={<EmptyState icon="basket-outline" title={error || t('catalog.empty')} />}
          renderItem={({ item }) => (
            <Pressable
              onPress={() => router.push({ pathname: '/product/[id]', params: { id: item.id } })}
              style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.lg, paddingVertical: space.md, backgroundColor: pressed ? colors.greenSoft : colors.card })}
            >
              <View style={{ marginRight: space.md }}>
                <ProductImage productId={item.id} name={item.name} imageVersion={item.imageVersion} size={46} />
              </View>
              <View style={{ flex: 1, paddingRight: space.md }}>
                <Text style={type.body}>{item.name}</Text>
                <Text style={[type.money, { fontSize: 16, marginTop: 2 }]}>{formatRs(item.salePrice)}</Text>
              </View>
              {item.status !== 'OK' ? <Pill tone={item.status === 'OUT' ? 'danger' : 'warn'} text={item.status === 'OUT' ? t('catalog.outOfStock') : t('catalog.lowStock')} /> : null}
            </Pressable>
          )}
        />
      )}
    </View>
  );
}
