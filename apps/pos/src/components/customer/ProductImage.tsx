import { useEffect, useState } from 'react';
import { Image, View } from 'react-native';
import { categoryIconKey, swatchFor } from '@retail-pos/core';
import { useCustomerApp } from '../../lib/customer/app-state';
import { categoryGlyph, radius } from '../../theme';
import { Ionicons, type IconName } from '../ui';

/** Just the sizing bit of a style — enough to stretch the image to its parent without pulling in full ViewStyle/ImageStyle (whose `overflow` types don't agree). */
type FillSize = { width?: number | string; height?: number | string; aspectRatio?: number };

/**
 * An item's picture (public route, no auth needed), or a category icon on a candy-bright tile when
 * it has none. Pass `size` for a fixed square thumbnail (list rows), or `fill` to stretch to the
 * parent instead (a product card's image area, where the parent controls width/aspect ratio via its
 * own style).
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
  const { core } = useCustomerApp();
  const uri = imageVersion !== undefined ? `${core.apiUrl.replace(/\/+$/, '')}/products/${productId}/image?v=${imageVersion}` : undefined;
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [uri]);

  const { bg, fg } = swatchFor(productId);
  const sizing: FillSize = fill ?? { width: size, height: size };
  // An icon doesn't need to fill the tile the way a single letter did -- scale it down a bit so
  // there's breathing room around it, the way a real product photo would have.
  const iconSize = Math.round((letterSize ?? Math.round(size * 0.4)) * 1.15);
  const common = { ...sizing, borderRadius: fill ? rounded : (rounded ?? radius.md), overflow: 'hidden' as const, backgroundColor: bg };
  if (uri && !broken) {
    return <Image accessibilityLabel={`${name} ki photo`} source={{ uri }} onError={() => setBroken(true)} style={common} resizeMode="cover" />;
  }
  const glyph = (categoryGlyph[categoryIconKey(name)] ?? 'cube') as IconName;
  return (
    <View style={[common, { alignItems: 'center', justifyContent: 'center' }]}>
      <Ionicons name={glyph} size={iconSize} color={fg} />
    </View>
  );
}
