import { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { formatRs } from '@retail-pos/core';
import { parseQuantity, parseRupees } from '@retail-pos/pos-kit';
import { Image } from 'react-native';
import { pickPhoto, previewUri, type Photo } from '../lib/photo';
import { Button, Chip, Field, Ionicons, Message, Section, s } from '../components/ui';
import { useApp } from '../lib/app-state';
import { fill, useLang } from '../lib/i18n';
import { errorCode, say } from '../lib/messages';
import { unitLabel } from '../lib/units';
import { colors, fonts, radius, space, type } from '../theme';

const UNITS = ['PIECE', 'PACK', 'DOZEN', 'CARTON', 'KG', 'GRAM', 'LITRE', 'METRE'];

/** Add an item on the spot (usually after a scan found nothing). Owner and manager only; needs the internet. */
export default function NewItem() {
  const { core, dispatch, refresh } = useApp();
  const { lang, t } = useLang();
  const params = useLocalSearchParams<{ barcode?: string; name?: string; addToCart?: string; then?: string }>();

  const [name, setName] = useState(params.name ?? '');
  const [barcode, setBarcode] = useState(params.barcode ?? '');
  const [unit, setUnit] = useState('PIECE');
  const [cost, setCost] = useState('');
  const [price, setPrice] = useState('');
  const [stock, setStock] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [photo, setPhoto] = useState<Photo | undefined>();

  const costPaisa = cost.trim() ? parseRupees(cost) : undefined;
  const pricePaisa = price.trim() ? parseRupees(price) : undefined;
  const stockQty = stock.trim() ? parseQuantity(stock) : undefined;
  const profit = costPaisa !== undefined && pricePaisa !== undefined && pricePaisa > 0 ? pricePaisa - costPaisa : undefined;
  const ready = name.trim().length > 0 && costPaisa !== undefined && pricePaisa !== undefined && !(stock.trim() && stockQty === undefined);

  if (!core.session.can('products.manage')) {
    return (
      <View style={[s.screen, s.pad]}>
        <Message tone="warn" text={say('NOT_ALLOWED', lang)} />
        <Button title={t('common.back')} kind="secondary" onPress={() => router.back()} />
      </View>
    );
  }

  async function addPhoto(source: 'camera' | 'library') {
    setError('');
    const got = await pickPhoto(source);
    if (!got) return;
    if ('denied' in got) setError(say('CAMERA_DENIED', lang));
    else setPhoto(got.photo);
  }

  async function save() {
    if (!ready || costPaisa === undefined || pricePaisa === undefined) return;
    setBusy(true);
    setError('');
    try {
      const made = await core.catalog.createProduct({
        name,
        ...(barcode.trim() && { barcode: barcode.trim() }),
        unit,
        costPrice: costPaisa,
        salePrice: pricePaisa,
        ...(stockQty !== undefined && { openingStock: stockQty }),
      });
      // The item exists now; a photo that fails to upload can be added later from the item's edit screen.
      if (photo) await core.catalog.setImage(made.id, photo).catch(() => undefined);
      refresh();
      if (params.addToCart === '1') dispatch({ type: 'add', productId: made.id });
      if (params.then === 'scan') router.replace({ pathname: '/scan', params: { mode: 'stock' } });
      else router.back();
    } catch (e) {
      setError(say(errorCode(e), lang));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={s.screen}>
      <ScrollView contentContainerStyle={{ padding: space.md, paddingBottom: space.xl }} keyboardShouldPersistTaps="handled">
        <Section title={t('common.itemIdentity')}>
          <View style={{ paddingTop: space.md }}>
            <Field label={t('common.itemName')} value={name} onChangeText={setName} placeholder={t('newItem.namePlaceholder')} autoFocus={!params.name} />
            <Field label={t('newItem.barcodeOptional')} value={barcode} onChangeText={setBarcode} keyboardType="number-pad" placeholder={t('newItem.barcodePlaceholder')} />
            <Text style={s.label}>{t('newItem.soldByLabel')}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginBottom: space.sm }}>
              {UNITS.map((u) => (
                <Chip key={u} title={unitLabel(u)} active={unit === u} onPress={() => setUnit(u)} />
              ))}
            </View>
          </View>
        </Section>

        <Section title={t('newItem.photoOptional')}>
          <View style={{ paddingVertical: space.md, flexDirection: 'row', alignItems: 'center', gap: space.md }}>
            <View style={{ width: 88, height: 88, borderRadius: radius.md, overflow: 'hidden', backgroundColor: colors.greenSoft, alignItems: 'center', justifyContent: 'center' }}>
              {photo ? <Image source={{ uri: previewUri(photo) }} style={{ width: 88, height: 88 }} /> : <Ionicons name="image-outline" size={30} color={colors.green} />}
            </View>
            <View style={{ flex: 1, gap: space.sm }}>
              <Button title={photo ? t('newItem.retakePhoto') : t('common.cameraPhoto')} icon="camera-outline" kind="secondary" onPress={() => addPhoto('camera')} />
              <Button title={t('common.chooseGallery')} icon="images-outline" kind="ghost" onPress={() => addPhoto('library')} />
            </View>
          </View>
        </Section>

        <Section title={t('newItem.priceStockTitle')}>
          <View style={{ paddingTop: space.md }}>
            <Field label={t('common.costPriceLabel')} value={cost} onChangeText={setCost} keyboardType="decimal-pad" />
            <Field label={t('common.salePriceLabel')} value={price} onChangeText={setPrice} keyboardType="decimal-pad" />
            {profit !== undefined ? (
              <Text style={[type.small, { marginBottom: space.md, color: profit < 0 ? colors.danger : colors.ok, fontWeight: '600', fontFamily: fonts.semibold }]}>
                {profit < 0 ? fill(t('common.lossPerUnit'), { amt: formatRs(-profit) }) : fill(t('common.profitPerUnit'), { amt: formatRs(profit) })}
              </Text>
            ) : null}
            <Field label={t('newItem.currentStockLabel')} value={stock} onChangeText={setStock} keyboardType="decimal-pad" hint={t('newItem.stockHint')} />
          </View>
        </Section>

      </ScrollView>
      <View style={{ padding: space.md, backgroundColor: colors.card, borderTopWidth: 1, borderTopColor: colors.line }}>
        {error ? <Message tone="danger" text={error} /> : null}
        <Button title={busy ? t('common.wait') : params.addToCart === '1' ? t('newItem.createAndAddToBill') : params.then === 'scan' ? t('newItem.createNextScan') : t('common.createItem')} icon="checkmark-circle" disabled={busy || !ready} onPress={save} />
      </View>
    </View>
  );
}
