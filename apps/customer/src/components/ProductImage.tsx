import { useEffect, useState } from 'react';
import { Image, Text, View } from 'react-native';
import { useApp } from '../lib/app-state';
import { avatarPalette, fonts, radius } from '../theme';

/** Same item always gets the same accent, picked from the design palette by its id. */
function swatch(productId: string): { bg: string; fg: string } {
  let h = 0;
  for (let i = 0; i < productId.length; i++) h = (h * 31 + productId.charCodeAt(i)) >>> 0;
  return avatarPalette[h % avatarPalette.length]!;
}

/** An item's picture (public route, no auth needed), or its first letter on an accent square when it has none. */
export function ProductImage({ productId, name, imageVersion, size = 44 }: { productId: string; name: string; imageVersion?: number; size?: number }) {
  const { core } = useApp();
  const uri = imageVersion !== undefined ? `${core.apiUrl.replace(/\/+$/, '')}/products/${productId}/image?v=${imageVersion}` : undefined;
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [uri]);

  const { bg, fg } = swatch(productId);
  const box = { width: size, height: size, borderRadius: radius.md, overflow: 'hidden' as const };
  if (uri && !broken) {
    return <Image accessibilityLabel={`${name} ki photo`} source={{ uri }} onError={() => setBroken(true)} style={[box, { backgroundColor: bg }]} resizeMode="cover" />;
  }
  return (
    <View style={[box, { backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }]}>
      <Text style={{ color: fg, fontFamily: fonts.extrabold, fontSize: Math.round(size * 0.4) }}>{(name.trim()[0] ?? '?').toUpperCase()}</Text>
    </View>
  );
}
