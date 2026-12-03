import { Pressable, Text, View } from 'react-native';
import { formatRs } from '@retail-pos/core';
import type { CustomerProduct } from '../../lib/customer/api';
import { colors, fonts, radius, shadow, space, type } from '../../theme';
import { Ionicons } from '../ui';
import { ProductImage } from './ProductImage';

/**
 * A shop-grid tile: picture, name, price, and a quick "+" to add one without opening the product.
 * Tapping anywhere else opens the full product screen (for quantity, limits, etc).
 */
export function ProductCard({
  product,
  onPress,
  onQuickAdd,
  outOfStockLabel,
  lowStockLabel,
}: {
  product: CustomerProduct;
  onPress: () => void;
  onQuickAdd: () => void;
  outOfStockLabel: string;
  lowStockLabel: string;
}) {
  const outOfStock = product.status === 'OUT';
  const low = product.status === 'LOW';

  // The quick-add button sits visually on top of the image's bottom-right corner, but it must be a
  // *sibling* of the "open product" Pressable, not nested inside it — react-native-web renders
  // accessibilityRole="button" as a real <button>, and a <button> cannot contain another <button>.
  return (
    <View style={styles.card}>
      <View style={styles.imageWrap}>
        <Pressable accessibilityRole="button" accessibilityLabel={product.name} onPress={onPress} style={({ pressed }) => [pressed && { opacity: 0.92 }]}>
          <ProductImage productId={product.id} name={product.name} imageVersion={product.imageVersion} fill={{ width: '100%', aspectRatio: 1 }} rounded={radius.md} letterSize={34} />
        </Pressable>
        {outOfStock || low ? (
          <View style={[styles.badge, { backgroundColor: outOfStock ? colors.dangerSoft : colors.warnSoft }]}>
            <Text style={{ color: outOfStock ? colors.danger : colors.warn, fontSize: 11, fontFamily: fonts.bold }}>{outOfStock ? outOfStockLabel : lowStockLabel}</Text>
          </View>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${product.name} add`}
          disabled={outOfStock}
          onPress={onQuickAdd}
          style={({ pressed }) => [styles.addButton, { opacity: outOfStock ? 0.35 : pressed ? 0.85 : 1 }]}
        >
          <Ionicons name="add" size={18} color={colors.primaryText} />
        </Pressable>
      </View>
      <Pressable accessibilityLabel={product.name} onPress={onPress} style={styles.info}>
        <Text numberOfLines={2} style={styles.name}>
          {product.name}
        </Text>
        <Text style={[type.money, styles.price]}>{formatRs(product.salePrice)}</Text>
      </Pressable>
    </View>
  );
}

const styles = {
  card: {
    flex: 1,
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.line,
    padding: space.sm,
    ...shadow,
  } as const,
  imageWrap: { position: 'relative' as const },
  badge: { position: 'absolute' as const, top: 8, left: 8, paddingHorizontal: 8, paddingVertical: 3, borderRadius: radius.pill },
  addButton: {
    position: 'absolute' as const,
    right: 8,
    bottom: 8,
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: colors.primary,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    ...shadow,
  } as const,
  info: { paddingTop: space.sm, paddingHorizontal: 2 },
  name: { ...type.body, fontSize: 14, lineHeight: 18, minHeight: 36 },
  price: { fontSize: 15, marginTop: 5 },
};
