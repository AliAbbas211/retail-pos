import { useCallback, useEffect, useState } from 'react';
import { router, useFocusEffect } from 'expo-router';
import { ActivityIndicator, FlatList, View } from 'react-native';
import { ProductCard } from '../../../components/customer/ProductCard';
import { EmptyState, SearchBar, s } from '../../../components/ui';
import type { CustomerProduct } from '../../../lib/customer/api';
import { useCustomerApp } from '../../../lib/customer/app-state';
import { useLang } from '../../../lib/customer/i18n';
import { errorCode, say } from '../../../lib/customer/messages';
import { colors, space } from '../../../theme';

export default function Shop() {
  const { core, dispatch } = useCustomerApp();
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
      <View style={{ padding: space.md, paddingBottom: space.sm }}>
        <SearchBar placeholder={t('catalog.search')} value={text} onChangeText={setText} autoCorrect={false} />
      </View>
      {items === undefined && !error ? (
        <ActivityIndicator style={{ marginTop: space.xxl }} color={colors.primary} />
      ) : (
        <FlatList
          data={filtered}
          keyExtractor={(p) => p.id}
          numColumns={2}
          columnWrapperStyle={{ gap: space.md, paddingHorizontal: space.md }}
          contentContainerStyle={{ gap: space.md, paddingBottom: space.xl }}
          ListEmptyComponent={<EmptyState icon="basket-outline" title={error || t('catalog.empty')} />}
          renderItem={({ item }) => (
            <ProductCard
              product={item}
              onPress={() => router.push({ pathname: '/product/[id]', params: { id: item.id } })}
              onQuickAdd={() => dispatch({ type: 'add', productId: item.id, quantity: 1 })}
              outOfStockLabel={t('catalog.outOfStock')}
              lowStockLabel={t('catalog.lowStock')}
            />
          )}
        />
      )}
    </View>
  );
}
