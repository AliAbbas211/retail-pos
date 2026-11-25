import { useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { Button, EmptyState, Message, s } from '../components/ui';
import { useApp } from '../lib/app-state';
import { fill, useLang } from '../lib/i18n';
import { colors, fonts, space } from '../theme';

export default function Scan() {
  const { core, dispatch } = useApp();
  const { t } = useLang();
  const { mode } = useLocalSearchParams<{ mode?: string }>();
  const stockMode = mode === 'stock';
  const [permission, requestPermission] = useCameraPermissions();
  const [message, setMessage] = useState('');
  const [unknown, setUnknown] = useState('');
  const busy = useRef(false);

  if (!permission) return <View style={s.screen} />;
  if (!permission.granted) {
    return (
      <View style={s.screen}>
        <EmptyState icon="camera-outline" title={t('scan.permissionTitle')} hint={t('scan.permissionHint')}>
          <View style={{ height: space.lg }} />
          <Button title={t('scan.grantPermission')} onPress={() => void requestPermission()} />
        </EmptyState>
      </View>
    );
  }

  function onScanned(code: string) {
    if (busy.current) return;
    busy.current = true;
    const p = core.cache.byBarcode(code);
    if (stockMode) {
      // Counting the shelf: a known item asks "how many came in", an unknown one opens the new item form. Then back to scanning.
      if (p) router.replace({ pathname: '/stock-in', params: { productId: p.id, then: 'scan' } });
      else router.replace({ pathname: '/new-item', params: { barcode: code, then: 'scan' } });
      return;
    }
    if (p) {
      dispatch({ type: 'add', productId: p.id });
      router.back();
    } else {
      setMessage(fill(t('scan.notFound'), { code }));
      if (core.session.can('products.manage')) setUnknown(code);
      setTimeout(() => {
        busy.current = false;
      }, 1500);
    }
  }

  return (
    <View style={{ flex: 1, backgroundColor: '#000' }}>
      <CameraView
        style={{ flex: 1 }}
        facing="back"
        barcodeScannerSettings={{ barcodeTypes: ['ean13', 'ean8', 'upc_a', 'upc_e', 'code128', 'code39', 'qr'] }}
        onBarcodeScanned={({ data }) => onScanned(data)}
      />
      <View pointerEvents="none" style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, alignItems: 'center', justifyContent: 'center' }}>
        <View style={{ width: '78%', aspectRatio: 1.6, borderWidth: 3, borderColor: colors.primary, borderRadius: 16 }} />
        <Text style={{ color: '#fff', marginTop: space.lg, fontSize: 15, fontWeight: '600', fontFamily: fonts.semibold }}>{stockMode ? t('scan.stockModeHint') : t('scan.normalHint')}</Text>
      </View>
      {message ? (
        <View style={{ position: 'absolute', bottom: 32, left: space.lg, right: space.lg }}>
          <Message tone="warn" text={message} />
          {unknown ? <Button title={t('scan.createNow')} icon="add-circle" onPress={() => router.replace({ pathname: '/new-item', params: { barcode: unknown, addToCart: '1' } })} /> : null}
        </View>
      ) : null}
    </View>
  );
}
