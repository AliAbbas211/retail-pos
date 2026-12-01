import { useEffect, useState } from 'react';
import { Image, View } from 'react-native';
import { categoryIconKey, swatchFor } from '@retail-pos/core';
import { useApp } from '../lib/app-state';
import { categoryGlyph, radius } from '../theme';
import { Ionicons, type IconName } from './ui';

/** An item's picture, or a category icon on a candy-bright tile when it has none (or the picture cannot load, e.g. no internet). */
export function ProductImage({ productId, name, size = 44 }: { productId: string; name: string; size?: number }) {
  const { core, tick } = useApp();
  const uri = core.catalog.imageUrl(productId);
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [uri, tick]);

  const { bg, fg } = swatchFor(productId);
  const box = { width: size, height: size, borderRadius: radius.md, overflow: 'hidden' as const };
  if (uri && !broken) {
    return <Image accessibilityLabel={`${name} ki photo`} source={{ uri }} onError={() => setBroken(true)} style={[box, { backgroundColor: bg }]} resizeMode="cover" />;
  }
  const glyph = (categoryGlyph[categoryIconKey(name)] ?? 'cube') as IconName;
  return (
    <View style={[box, { backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }]}>
      <Ionicons name={glyph} size={Math.round(size * 0.46)} color={fg} />
    </View>
  );
}
