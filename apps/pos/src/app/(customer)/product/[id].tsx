import { useEffect, useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { formatRs } from '@retail-pos/core';
import { ProductImage } from '../../../components/customer/ProductImage';
import { Button, Ionicons, Message, Pill, s } from '../../../components/ui';
import type { CustomerProduct } from '../../../lib/customer/api';
import { useCustomerApp } from '../../../lib/customer/app-state';
import { fill, useLang } from '../../../lib/customer/i18n';
import { errorCode, say } from '../../../lib/customer/messages';
import { colors, fonts, radius, shadow, space, type } from '../../../theme';

export default function ProductDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { core, cart, dispatch } = useCustomerApp();
  const { lang, t } = useLang();
  const [product, setProduct] = useState<CustomerProduct>();
  const [error, setError] = useState('');
  const [qty, setQty] = useState(1);
  const [added, setAdded] = useState(false);

  useEffect(() => {
    core.api
      .getProduct(id)
      .then(setProduct)
      .catch((e) => setError(say(errorCode(e), lang)));
  }, [core, id, lang]);

  if (!product) {
    return (
      <View style={[s.screen, { alignItems: 'center', justifyContent: 'center' }]}>
        {error ? <Message tone="danger" text={error} /> : <ActivityIndicator color={colors.primary} />}
      </View>
    );
  }

  const inCart = cart.lines.find((l) => l.productId === product.id)?.quantity ?? 0;
  const outOfStock = product.status === 'OUT';

  function addToCart() {
    dispatch({ type: 'add', productId: product!.id, quantity: qty });
    setAdded(true);
    setTimeout(() => setAdded(false), 1500);
  }

  return (
    <ScrollView style={s.screen} contentContainerStyle={{ padding: space.lg }}>
      <View style={{ borderRadius: radius.lg, overflow: 'hidden', marginBottom: space.lg, ...shadow }}>
        <ProductImage productId={product.id} name={product.name} imageVersion={product.imageVersion} fill={{ width: '100%', aspectRatio: 1 }} rounded={radius.lg} letterSize={64} />
      </View>
      <Text style={[type.title, { marginBottom: 4 }]}>{product.name}</Text>
      <Text style={[type.money, { fontSize: 22, marginBottom: space.sm }]}>{formatRs(product.salePrice)}</Text>
      {product.status !== 'OK' ? (
        <Pill tone={product.status === 'OUT' ? 'danger' : 'warn'} text={product.status === 'OUT' ? t('catalog.outOfStock') : t('catalog.lowStock')} />
      ) : null}
      {product.purchaseLimit ? (
        <Text style={[type.small, { marginTop: space.sm }]}>{fill(t('product.limitNote'), { qty: product.purchaseLimit.quantity, period: t(product.purchaseLimit.period === 'PER_DAY' ? 'product.perDay' : 'product.perOrder') })}</Text>
      ) : null}
      {inCart > 0 ? <Text style={[type.small, { marginTop: space.sm, color: colors.ok }]}>{`${t('common.add')}: ${inCart}`}</Text> : null}

      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginVertical: space.xl, gap: space.lg }}>
        <Pressable onPress={() => setQty((q) => Math.max(1, q - 1))} style={s.iconButton}>
          <Ionicons name="remove" size={22} color={colors.green} />
        </Pressable>
        <Text style={{ fontSize: 22, fontFamily: fonts.bold, minWidth: 40, textAlign: 'center' }}>{qty}</Text>
        <Pressable
          onPress={() => setQty((q) => (product.purchaseLimit?.period === 'PER_ORDER' ? Math.min(product.purchaseLimit.quantity, q + 1) : q + 1))}
          style={s.iconButton}
        >
          <Ionicons name="add" size={22} color={colors.green} />
        </Pressable>
      </View>

      {error ? <Message tone="danger" text={error} /> : null}
      {added ? <Message tone="ok" text={t('product.addedToCart')} /> : null}
      <Button title={t('common.add')} onPress={addToCart} disabled={outOfStock} icon="bag-add-outline" />
      {cart.lines.length > 0 ? <Button title={t('cart.title')} kind="secondary" onPress={() => router.push('/cart')} style={{ marginTop: space.sm }} /> : null}
    </ScrollView>
  );
}
