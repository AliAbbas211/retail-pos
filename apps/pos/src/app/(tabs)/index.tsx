import { useMemo, useState } from 'react';
import { FlatList, Pressable, Text, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { cartCount, parseQuantity, parseRupees, priceAfterPercentOff, toQuoteInput } from '@retail-pos/pos-kit';
import { discountExceedsCashierLimit, formatRs } from '@retail-pos/core';
import { ProductImage } from '../../components/ProductImage';
import { Button, Chip, EmptyState, IconButton, Ionicons, Message, SearchBar, s } from '../../components/ui';
import { useApp } from '../../lib/app-state';
import { fill, useLang } from '../../lib/i18n';
import { errorCode, say } from '../../lib/messages';
import { unitLabel } from '../../lib/units';
import { colors, fonts, radius, space, type } from '../../theme';

/** Quantity that can be tapped and typed (for kg, metres), with - and + for whole pieces. */
function Qty({ value, onChange }: { value: number; onChange: (q: number) => void }) {
  const { t } = useLang();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const step = (d: number) => onChange(Math.max(0, Math.round((value + d) * 1000) / 1000));
  const circle = { width: 40, height: 40, borderRadius: 20, borderWidth: 1, borderColor: colors.line, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: colors.card };
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      <Pressable accessibilityLabel={t('home.decrease')} onPress={() => step(-1)} style={circle}>
        <Ionicons name="remove" size={20} color={colors.green} />
      </Pressable>
      {editing ? (
        <TextInput
          autoFocus
          value={text}
          onChangeText={setText}
          keyboardType="decimal-pad"
          selectTextOnFocus
          onBlur={() => setEditing(false)}
          onSubmitEditing={() => {
            const q = parseQuantity(text);
            if (q !== undefined) onChange(q);
            setEditing(false);
          }}
          style={{ width: 64, height: 40, textAlign: 'center', fontSize: 18, fontWeight: '700', fontFamily: fonts.bold, borderBottomWidth: 2, borderBottomColor: colors.primary, color: colors.text }}
        />
      ) : (
        <Pressable accessibilityLabel={t('home.editQty')} onPress={() => { setText(String(value)); setEditing(true); }} style={{ minWidth: 56, height: 40, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={[type.money, { fontSize: 18 }]}>{value}</Text>
        </Pressable>
      )}
      <Pressable accessibilityLabel={t('home.increase')} onPress={() => step(1)} style={[circle, { backgroundColor: colors.greenSoft, borderColor: colors.greenSoft }]}>
        <Ionicons name="add" size={20} color={colors.green} />
      </Pressable>
    </View>
  );
}

/** Type a lower price per unit for one line (a haggle, a damaged packet). Shown to the server as a discount, so the discount limit applies. */
function PriceEditor({ listPrice, quantity, current, limit, onSave, onClose }: { listPrice: number; quantity: number; current: number; limit: number | undefined; onSave: (unitPrice: number | undefined) => void; onClose: () => void }) {
  const { t } = useLang();
  const [text, setText] = useState(String(current / 100));
  const paisa = text.trim() ? parseRupees(text) : undefined;
  let problem = '';
  if (paisa === undefined) problem = t('home.priceInvalidHint');
  else if (paisa > listPrice) problem = fill(t('home.priceAboveShelf'), { amt: formatRs(listPrice) });
  else if (paisa < listPrice && limit !== undefined && discountExceedsCashierLimit({ type: 'fixed', value: Math.round((listPrice - paisa) * quantity) }, Math.round(listPrice * quantity), limit)) problem = fill(t('home.discountLimitHint'), { limit });
  const save = () => {
    if (paisa === undefined || problem) return;
    onSave(paisa === listPrice ? undefined : paisa);
    onClose();
  };
  const chipOk = (percent: number) => {
    const p = priceAfterPercentOff(listPrice, percent);
    return limit === undefined || !discountExceedsCashierLimit({ type: 'fixed', value: Math.round((listPrice - p) * quantity) }, Math.round(listPrice * quantity), limit);
  };
  return (
    <View style={{ marginTop: space.sm, padding: space.md, borderRadius: radius.md, backgroundColor: colors.bg }}>
      <Text style={[type.small, { marginBottom: 6, fontWeight: '600', fontFamily: fonts.semibold }]}>{fill(t('home.newRateLabel'), { amt: formatRs(listPrice) })}</Text>
      <TextInput autoFocus value={text} onChangeText={setText} keyboardType="decimal-pad" selectTextOnFocus onSubmitEditing={save} style={[s.input, { minHeight: 48 }]} />
      {problem ? <Text style={{ color: colors.danger, fontSize: 13, marginTop: 6, fontWeight: '600', fontFamily: fonts.semibold }}>{problem}</Text> : null}
      <Text style={[type.small, { marginTop: space.sm, marginBottom: 4 }]}>{t('home.orDiscount')}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        {[5, 10, 15, 20].map((percent) => {
          const ok = chipOk(percent);
          return (
            <Chip
              key={percent}
              title={`${percent}% off`}
              active={paisa === priceAfterPercentOff(listPrice, percent)}
              onPress={ok ? () => setText(String(priceAfterPercentOff(listPrice, percent) / 100)) : () => undefined}
              icon={ok ? undefined : 'lock-closed-outline'}
            />
          );
        })}
      </View>
      <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.sm }}>
        <Button title={t('common.apply')} onPress={save} disabled={!!problem} style={{ flex: 1, minHeight: 48 }} />
        <Button title={t('common.close')} kind="ghost" onPress={onClose} style={{ minHeight: 48 }} />
      </View>

    </View>
  );
}

export default function Bill() {
  const { core, cart, dispatch, tick } = useApp();
  const { lang, t } = useLang();
  void tick;
  const [text, setText] = useState('');
  const [note, setNote] = useState('');
  const [pricing, setPricing] = useState<string>();

  const results = useMemo(() => core.cache.search(text), [core, text, tick]);
  const shelf = useMemo(() => [...core.cache.products()].sort((a, b) => a.name.localeCompare(b.name)).slice(0, 12), [core, tick]);

  const quote = useMemo(() => {
    if (cart.lines.length === 0) return undefined;
    try {
      return core.shop.quote(toQuoteInput(cart));
    } catch (e) {
      return say(errorCode(e), lang);
    }
  }, [core, cart, tick, lang]);

  function add(productId: string) {
    dispatch({ type: 'add', productId });
    setText('');
    setNote('');
  }

  function submit() {
    const code = text.trim();
    if (!code) return;
    const exact = core.cache.byBarcode(code);
    if (exact) return add(exact.id);
    if (results.length === 1 && results[0]) return add(results[0].id);
    setNote(results.length === 0 ? t('home.noItemFound') : '');
  }

  const canAdd = core.session.can('products.manage');
  const user = core.session.user();
  const canPrice = core.session.can('discount.give');
  function newItem() {
    const code = text.trim();
    const isCode = /^\d{4,}$/.test(code);
    setText('');
    setNote('');
    router.push({ pathname: '/new-item', params: { addToCart: '1', ...(code && (isCode ? { barcode: code } : { name: code })) } });
  }

  const stockOf = (id: string) => core.shop.product(id)?.onHand ?? 0;
  const searching = text.trim().length > 0;
  const ready = !!quote && typeof quote !== 'string';

  return (
    <View style={s.screen}>
      <View style={{ flexDirection: 'row', padding: space.md, gap: space.sm }}>
        <SearchBar placeholder={t('home.searchPlaceholder')} value={text} onChangeText={(v) => { setText(v); setNote(''); }} onSubmitEditing={submit} returnKeyType="search" autoCorrect={false} />
        <IconButton icon="barcode-outline" label={t('home.scanLabel')} onPress={() => router.push('/scan')} />
      </View>
      {note ? <View style={{ paddingHorizontal: space.md }}><Message tone="warn" text={note} /></View> : null}

      {searching ? (
        <FlatList
          key="results"
          data={results}
          keyExtractor={(p) => p.id}
          keyboardShouldPersistTaps="handled"
          ItemSeparatorComponent={() => <View style={{ height: 1, backgroundColor: colors.line, marginLeft: space.lg }} />}
          style={{ backgroundColor: colors.card, borderTopWidth: 1, borderTopColor: colors.line }}
          ListEmptyComponent={
            <EmptyState icon="search" title={t('home.noResultsTitle')} hint={canAdd ? t('home.noResultsHintCanAdd') : t('home.noResultsHintNoAdd')}>
              {canAdd ? (
                <View style={{ marginTop: space.lg, alignSelf: 'stretch' }}>
                  <Button title={t('home.createNewItem')} icon="add-circle" onPress={() => newItem()} />
                </View>
              ) : null}
            </EmptyState>
          }
          renderItem={({ item }) => {
            const stock = stockOf(item.id);
            return (
              <Pressable onPress={() => add(item.id)} style={({ pressed }) => ({ paddingHorizontal: space.lg, paddingVertical: space.md, flexDirection: 'row', alignItems: 'center', backgroundColor: pressed ? colors.greenSoft : colors.card })}>
                <View style={{ marginRight: space.md }}>
                  <ProductImage productId={item.id} name={item.name} size={42} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={type.body}>{item.name}</Text>
                  <Text style={{ fontSize: 13, color: stock <= 0 ? colors.danger : colors.muted }}>
                    {stock <= 0 ? t('common.outOfStock') : fill(t('home.stockAvailable'), { stock, unit: unitLabel(item.unit) })}
                  </Text>
                </View>
                <Text style={[type.money, { fontSize: 16 }]}>{formatRs(item.salePrice)}</Text>
              </Pressable>
            );
          }}
        />
      ) : cart.lines.length === 0 ? (
        <FlatList
          key="shelf"
          data={shelf}
          numColumns={2}
          keyExtractor={(p) => p.id}
          contentContainerStyle={{ padding: space.md }}
          columnWrapperStyle={{ gap: space.sm }}
          ListHeaderComponent={
            <View style={{ paddingBottom: space.md, paddingHorizontal: 2 }}>
              <Text style={type.heading}>{t('home.startBillTitle')}</Text>
              <Text style={type.small}>{t('home.startBillHint')}</Text>
            </View>
          }
          ListEmptyComponent={<EmptyState icon="cloud-download-outline" title={t('common.noItemsYet')} hint={t('common.syncHint')} />}
          renderItem={({ item }) => (
            <Pressable onPress={() => add(item.id)} style={({ pressed }) => ({ flexBasis: '48.5%', flexGrow: 0, maxWidth: '48.5%', marginBottom: space.sm, padding: space.md, minHeight: 84, borderRadius: radius.md, backgroundColor: pressed ? colors.greenSoft : colors.card, borderWidth: 1, borderColor: colors.line, justifyContent: 'space-between' })}>
              <View style={{ flexDirection: 'row', alignItems: 'flex-start', marginBottom: space.sm }}>
                <ProductImage productId={item.id} name={item.name} size={36} />
                <Text style={{ flex: 1, marginLeft: space.sm, fontSize: 15, fontWeight: '600', fontFamily: fonts.semibold, color: colors.text }} numberOfLines={2}>{item.name}</Text>
              </View>
              <Text style={[type.money, { fontSize: 15, color: colors.green }]}>{formatRs(item.salePrice)}</Text>
            </Pressable>
          )}
        />
      ) : (
        <FlatList
          key="cart"
          data={cart.lines}
          keyExtractor={(l) => l.productId}
          ItemSeparatorComponent={() => <View style={{ height: 1, backgroundColor: colors.line, marginLeft: space.lg }} />}
          style={{ backgroundColor: colors.card, borderTopWidth: 1, borderTopColor: colors.line }}
          ListFooterComponent={
            <View style={{ padding: space.lg }}>
              <Button title={t('home.addMoreItems')} kind="secondary" icon="add-circle-outline" onPress={() => router.push('/pick-item')} />
            </View>
          }
          renderItem={({ item }) => {
            const p = core.cache.product(item.productId);
            const short = item.quantity > stockOf(item.productId);
            return (
              <View style={{ paddingHorizontal: space.lg, paddingVertical: space.md }}>
                <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
                  <View style={{ marginRight: space.md }}>
                    <ProductImage productId={item.productId} name={p?.name ?? '?'} size={42} />
                  </View>
                  <View style={{ flex: 1, paddingRight: space.md }}>
                    <Text style={[type.body, { fontWeight: '600', fontFamily: fonts.semibold }]}>{p?.name ?? item.productId}</Text>
                    <Pressable disabled={!canPrice || !p} accessibilityLabel={fill(t('home.changeRateLabel'), { name: p?.name ?? '' })} onPress={() => setPricing(pricing === item.productId ? undefined : item.productId)} style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', paddingVertical: 2 }}>
                      {p && item.unitPrice !== undefined ? <Text style={[type.small, { textDecorationLine: 'line-through', marginRight: 6 }]}>{formatRs(p.salePrice)}</Text> : null}
                      <Text style={[type.small, item.unitPrice !== undefined && { color: colors.warn, fontWeight: '700', fontFamily: fonts.bold }]}>{p ? `${formatRs(item.unitPrice ?? p.salePrice)} x ${item.quantity}` : ''}</Text>
                      {canPrice && p ? <Ionicons name="create-outline" size={15} color={colors.green} style={{ marginLeft: 6 }} /> : null}
                    </Pressable>
                  </View>
                  <Pressable disabled={!canPrice || !p} accessibilityLabel={fill(t('home.changeRateTotalLabel'), { name: p?.name ?? '' })} onPress={() => setPricing(pricing === item.productId ? undefined : item.productId)} hitSlop={8}>
                    <Text style={[type.money, { fontSize: 17 }, item.unitPrice !== undefined && { color: colors.warn }]}>{p ? formatRs(Math.round((item.unitPrice ?? p.salePrice) * item.quantity)) : ''}</Text>
                  </Pressable>
                </View>
                {pricing === item.productId && p ? (
                  <PriceEditor listPrice={p.salePrice} quantity={item.quantity} current={item.unitPrice ?? p.salePrice} limit={user?.role === 'CASHIER' ? (user.maxDiscountPercent ?? 0) : undefined} onSave={(unitPrice) => dispatch({ type: 'setPrice', productId: item.productId, unitPrice })} onClose={() => setPricing(undefined)} />
                ) : null}
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: space.sm }}>
                  <Qty value={item.quantity} onChange={(q) => dispatch({ type: 'setQuantity', productId: item.productId, quantity: q })} />
                  <Pressable accessibilityLabel={t('home.removeFromCart')} onPress={() => dispatch({ type: 'remove', productId: item.productId })} style={{ padding: space.sm }}>
                    <Ionicons name="trash-outline" size={22} color={colors.danger} />
                  </Pressable>
                </View>
                {short ? <Text style={{ color: colors.warn, fontSize: 13, marginTop: 6, fontWeight: '600', fontFamily: fonts.semibold }}>{stockOf(item.productId) <= 0 ? t('home.phoneStockZero') : fill(t('home.phoneStockLeft'), { n: stockOf(item.productId) })}</Text> : null}
              </View>
            );
          }}
        />
      )}

      <View style={{ backgroundColor: colors.green, paddingHorizontal: space.lg, paddingVertical: space.md, flexDirection: 'row', alignItems: 'center' }}>
        <View style={{ flex: 1 }}>
          <Text style={{ color: colors.onGreenMuted, fontSize: 13 }}>{fill(t('home.itemsCountSuffix'), { n: cartCount(cart) })}</Text>
          <Text style={[type.money, { color: colors.onGreen, fontSize: 28 }]}>{ready ? formatRs(quote.netTotal) : formatRs(0)}</Text>
          {typeof quote === 'string' ? <Text style={{ color: '#FFB4A9', fontSize: 12 }}>{quote}</Text> : null}
        </View>
        <Button title={t('home.checkout')} icon="arrow-forward" disabled={!ready} onPress={() => router.push('/checkout')} style={{ minWidth: 160 }} />
      </View>
    </View>
  );
}
