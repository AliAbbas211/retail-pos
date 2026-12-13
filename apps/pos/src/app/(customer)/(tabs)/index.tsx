import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { router, useFocusEffect } from 'expo-router';
import { ActivityIndicator, FlatList, Pressable, Text, View } from 'react-native';
import { categoryIconKey, type IconKey } from '@retail-pos/core';
import { CategoryTile } from '../../../components/customer/CategoryTile';
import { ProductCard } from '../../../components/customer/ProductCard';
import { EmptyState, SearchBar, s } from '../../../components/ui';
import type { CustomerProduct } from '../../../lib/customer/api';
import { useCustomerApp } from '../../../lib/customer/app-state';
import { buildCatalogSections, catalogCategories, type CatalogSection } from '../../../lib/customer/catalog-sections';
import { useLang } from '../../../lib/customer/i18n';
import { errorCode, say } from '../../../lib/customer/messages';
import { colors, fonts, space } from '../../../theme';

/** Fixed-width wrapper so a ProductCard (normally `flex: 1` for a 2-column grid) sits nicely in a horizontal rail. */
const RAIL_CARD_WIDTH = 148;

export default function Shop() {
  const { core, dispatch } = useCustomerApp();
  const { lang, t } = useLang();
  const [text, setText] = useState('');
  const [category, setCategory] = useState<IconKey | null>(null);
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

  const all = items ?? [];
  const searching = text.trim().length > 0;
  const browsingCategory = !searching && category !== null;
  const showingHome = !searching && category === null;

  const categories = useMemo(() => catalogCategories(all), [all]);
  const sections = useMemo(() => buildCatalogSections(all), [all]);

  const filtered = useMemo(() => {
    const needle = text.trim().toLowerCase();
    return all.filter((p) => (!needle || p.name.toLowerCase().includes(needle)) && (category === null || categorize(p) === category));
  }, [all, text, category]);

  function quickAdd(productId: string) {
    dispatch({ type: 'add', productId, quantity: 1 });
  }

  function renderCard(item: CustomerProduct) {
    return (
      <ProductCard
        product={item}
        onPress={() => router.push({ pathname: '/product/[id]', params: { id: item.id } })}
        onQuickAdd={() => quickAdd(item.id)}
        outOfStockLabel={t('catalog.outOfStock')}
        lowStockLabel={t('catalog.lowStock')}
      />
    );
  }

  const header = (
    <View>
      <View style={{ paddingHorizontal: space.md, paddingTop: space.md, paddingBottom: space.sm }}>
        <SearchBar placeholder={t('catalog.search')} value={text} onChangeText={setText} autoCorrect={false} />
      </View>
      {!searching && categories.length > 0 ? (
        <FlatList
          horizontal
          showsHorizontalScrollIndicator={false}
          data={categories}
          keyExtractor={(k) => k}
          contentContainerStyle={{ paddingHorizontal: space.md, paddingBottom: space.md }}
          renderItem={({ item: key }) => (
            <CategoryTile categoryKey={key} label={t(`category.${key}`)} active={category === key} onPress={() => setCategory((c) => (c === key ? null : key))} />
          )}
        />
      ) : null}
      {browsingCategory ? (
        <Pressable onPress={() => setCategory(null)} style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.lg, paddingBottom: space.sm }}>
          <Text style={{ color: colors.primary, fontFamily: fonts.bold, fontSize: 15 }}>{`← ${t('category.all')}`}</Text>
        </Pressable>
      ) : null}
    </View>
  );

  if (items === undefined && !error) {
    return (
      <View style={s.screen}>
        {header}
        <ActivityIndicator style={{ marginTop: space.xxl }} color={colors.primary} />
      </View>
    );
  }

  if (showingHome && sections.length > 0) {
    return (
      <View style={s.screen}>
        <FlatList
          data={sections}
          keyExtractor={(sec) => sec.key}
          ListHeaderComponent={header}
          ListEmptyComponent={<EmptyState icon="basket-outline" title={error || t('catalog.empty')} />}
          contentContainerStyle={{ paddingBottom: space.xl }}
          renderItem={({ item: section }) => <CategoryRail section={section} label={t(`category.${section.key}`)} seeAllLabel={t('catalog.seeAll')} onSeeAll={() => setCategory(section.key)} renderCard={renderCard} />}
        />
      </View>
    );
  }

  return (
    <View style={s.screen}>
      <FlatList
        data={filtered}
        keyExtractor={(p) => p.id}
        numColumns={2}
        ListHeaderComponent={header}
        columnWrapperStyle={{ gap: space.md, paddingHorizontal: space.md }}
        contentContainerStyle={{ gap: space.md, paddingBottom: space.xl }}
        ListEmptyComponent={<EmptyState icon="basket-outline" title={error || t('catalog.empty')} />}
        renderItem={({ item }) => renderCard(item)}
      />
    </View>
  );
}

function CategoryRail({
  section,
  label,
  seeAllLabel,
  onSeeAll,
  renderCard,
}: {
  section: CatalogSection;
  label: string;
  seeAllLabel: string;
  onSeeAll: () => void;
  renderCard: (item: CustomerProduct) => ReactNode;
}) {
  return (
    <View style={{ marginBottom: space.lg }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: space.md, marginBottom: space.sm }}>
        <Text style={{ fontSize: 17, fontFamily: fonts.bold, color: colors.text }}>{label}</Text>
        {section.items.length > 4 ? (
          <Pressable onPress={onSeeAll} hitSlop={8}>
            <Text style={{ fontSize: 14, fontFamily: fonts.semibold, color: colors.primary }}>{seeAllLabel}</Text>
          </Pressable>
        ) : null}
      </View>
      <FlatList
        horizontal
        showsHorizontalScrollIndicator={false}
        data={section.items}
        keyExtractor={(p) => p.id}
        contentContainerStyle={{ paddingHorizontal: space.md, gap: space.md }}
        renderItem={({ item }) => <View style={{ width: RAIL_CARD_WIDTH }}>{renderCard(item)}</View>}
      />
    </View>
  );
}

// Re-derive a product's category the same way `buildCatalogSections` does, for the search/category filter above.
function categorize(p: CustomerProduct): IconKey {
  return categoryIconKey(p.name);
}
