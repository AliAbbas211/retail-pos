import { useEffect, useState } from 'react';
import { Image, Text, View } from 'react-native';
import { useApp } from '../lib/app-state';
import { avatarPalette, fonts, radius } from '../theme';

/** Just the sizing bit of a style — enough to stretch the image to its parent without pulling in full ViewStyle/ImageStyle (whose `overflow` types don't agree). */
type FillSize = { width?: number | string; height?: number | string; aspectRatio?: number };

/** Same item always gets the same accent, picked from the design palette by its id. */
function swatch(productId: string): { bg: string; fg: string } {
  let h = 0;
  for (let i = 0; i < productId.length; i++) h = (h * 31 + productId.charCodeAt(i)) >>> 0;
  return avatarPalette[h % avatarPalette.length]!;
}

/**
 * An item's picture (public route, no auth needed), or its first letter on an accent square when it has none.
 * Pass `size` for a fixed square thumbnail (list rows), or `fill` to stretch to the parent instead (a product
 * card's image area, where the parent controls width/aspect ratio via its own style).
 */
export function ProductImage({
  productId,
  name,
  imageVersion,
  size = 44,
  fill,
  rounded,
  letterSize,
}: {
  productId: string;
  name: string;
  imageVersion?: number;
  size?: number;
  fill?: FillSize;
  rounded?: number;
  letterSize?: number;
}) {
  const { core } = useApp();
  const uri = imageVersion !== undefined ? `${core.apiUrl.replace(/\/+$/, '')}/products/${productId}/image?v=${imageVersion}` : undefined;
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [uri]);

  const { bg, fg } = swatch(productId);
  const sizing: FillSize = fill ?? { width: size, height: size };
  const fontSize = letterSize ?? Math.round(size * 0.4);
  const common = { ...sizing, borderRadius: fill ? rounded : (rounded ?? radius.md), overflow: 'hidden' as const, backgroundColor: bg };
  if (uri && !broken) {
    return <Image accessibilityLabel={`${name} ki photo`} source={{ uri }} onError={() => setBroken(true)} style={common} resizeMode="cover" />;
  }
  return (
    <View style={[common, { alignItems: 'center', justifyContent: 'center' }]}>
      <Text style={{ color: fg, fontFamily: fonts.extrabold, fontSize }}>{(name.trim()[0] ?? '?').toUpperCase()}</Text>
    </View>
  );
}
