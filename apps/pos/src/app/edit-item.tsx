import { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { formatRs } from '@retail-pos/core';
import { parseRupees } from '@retail-pos/pos-kit';
import { ProductImage } from '../components/ProductImage';
import { pickPhoto } from '../lib/photo';
import { Button, Field, Message, Section, s } from '../components/ui';
import { useApp } from '../lib/app-state';
import { fill, useLang } from '../lib/i18n';
import { errorCode, say } from '../lib/messages';
import { unitLabel } from '../lib/units';
import { colors, fonts, space, type } from '../theme';

const rupees = (paisa: number | undefined) => (paisa === undefined ? '' : String(paisa / 100));

/** Correct an item: name, barcode and prices. Owner and manager only; needs the internet. */
export default function EditItem() {
  const { core, refresh } = useApp();
  const { lang, t } = useLang();
  const { productId } = useLocalSearchParams<{ productId?: string }>();
  const product = productId ? core.cache.product(productId) : undefined;

  const [name, setName] = useState(product?.name ?? '');
  const [barcode, setBarcode] = useState(product?.barcode ?? '');
  const [cost, setCost] = useState(rupees(product?.costPrice));
  const [price, setPrice] = useState(rupees(product?.salePrice));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (!product || !core.session.can('products.manage')) {
    return (
      <View style={[s.screen, s.pad]}>
        <Message tone="warn" text={product ? say('NOT_ALLOWED', lang) : say('PRODUCT_NOT_FOUND', lang)} />
        <Button title={t('common.back')} kind="secondary" onPress={() => router.back()} />
      </View>
    );
  }

  const costPaisa = cost.trim() ? parseRupees(cost) : undefined;
  const pricePaisa = price.trim() ? parseRupees(price) : undefined;
  const valid = name.trim().length > 0 && costPaisa !== undefined && pricePaisa !== undefined && pricePaisa > 0;
  const changed =
    name.trim() !== product.name || barcode.trim() !== (product.barcode ?? '') || costPaisa !== product.costPrice || pricePaisa !== product.salePrice;
  const profit = costPaisa !== undefined && pricePaisa !== undefined && pricePaisa > 0 ? pricePaisa - costPaisa : undefined;

  async function changePhoto(source: 'camera' | 'library') {
    if (!product) return;
    setError('');
    setBusy(true);
    try {
      const got = await pickPhoto(source);
      if (!got) return;
      if ('denied' in got) {
        setError(say('CAMERA_DENIED', lang));
        return;
      }
      await core.catalog.setImage(product.id, got.photo);
      refresh();
    } catch (e) {
      setError(say(errorCode(e), lang));
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!product || !valid || costPaisa === undefined || pricePaisa === undefined) return;
    setBusy(true);
    setError('');
    try {
      await core.catalog.updateProduct(product.id, { name, barcode, costPrice: costPaisa, salePrice: pricePaisa });
      refresh();
      router.back();
    } catch (e) {
      setError(say(errorCode(e), lang));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={s.screen}>
      <ScrollView contentContainerStyle={{ padding: space.md, paddingBottom: space.xl }} keyboardShouldPersistTaps="handled">
        <Section title={t('common.photo')}>
          <View style={{ paddingVertical: space.md, flexDirection: 'row', alignItems: 'center', gap: space.md }}>
            <ProductImage productId={product.id} name={product.name} size={88} />
            <View style={{ flex: 1, gap: space.sm }}>
              <Button title={busy ? t('common.wait') : t('common.cameraPhoto')} icon="camera-outline" kind="secondary" disabled={busy} onPress={() => changePhoto('camera')} />
              <Button title={t('common.chooseGallery')} icon="images-outline" kind="ghost" disabled={busy} onPress={() => changePhoto('library')} />
            </View>
          </View>
        </Section>

        <Section title={t('common.itemIdentity')}>
          <View style={{ paddingTop: space.md }}>
            <Field label={t('common.itemName')} value={name} onChangeText={setName} />
            <Field label={t('common.barcode')} value={barcode} onChangeText={setBarcode} keyboardType="number-pad" hint={t('editItem.barcodeHint')} />
            <Text style={[type.small, { marginBottom: space.sm }]}>{fill(t('editItem.soldByUnit'), { unit: unitLabel(product.unit) })}</Text>
          </View>
        </Section>

        <Section title={t('editItem.priceSectionTitle')}>
          <View style={{ paddingTop: space.md }}>
            <Field label={t('common.costPriceLabel')} value={cost} onChangeText={setCost} keyboardType="decimal-pad" />
            <Field label={t('common.salePriceLabel')} value={price} onChangeText={setPrice} keyboardType="decimal-pad" hint={t('editItem.priceHint')} />
            {profit !== undefined ? (
              <Text style={[type.small, { marginBottom: space.md, color: profit < 0 ? colors.danger : colors.ok, fontWeight: '600', fontFamily: fonts.semibold }]}>
                {profit < 0 ? fill(t('common.lossPerUnit'), { amt: formatRs(-profit) }) : fill(t('common.profitPerUnit'), { amt: formatRs(profit) })}
              </Text>
            ) : null}
          </View>
        </Section>
      </ScrollView>
      <View style={{ padding: space.md, backgroundColor: colors.card, borderTopWidth: 1, borderTopColor: colors.line }}>
        {error ? <Message tone="danger" text={error} /> : null}
        <Button title={busy ? t('common.wait') : changed ? t('editItem.saveChanges') : t('editItem.noChanges')} icon="checkmark-circle" disabled={busy || !valid || !changed} onPress={save} />
      </View>
    </View>
  );
}
