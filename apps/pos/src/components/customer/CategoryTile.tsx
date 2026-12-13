import { Pressable, Text, View } from 'react-native';
import type { IconKey } from '@retail-pos/core';
import { avatarPalette, categoryGlyph, colors, fonts, radius } from '../../theme';
import { Ionicons, type IconName } from '../ui';

/** Same category always lands on the same avatar colour, the same way `swatchFor` works for a single product. */
function paletteFor(key: IconKey) {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return avatarPalette[h % avatarPalette.length]!;
}

/**
 * One tile of the "shop by category" strip on the home screen: a round icon on a soft colour, the
 * category's name underneath. Tapping it filters the whole shop down to just that category --
 * the quick-commerce pattern (Krave Mart, Instamart, GrabMart) this app's catalog is modelled on.
 */
export function CategoryTile({ categoryKey, label, active, onPress }: { categoryKey: IconKey; label: string; active: boolean; onPress: () => void }) {
  const { bg, fg } = paletteFor(categoryKey);
  const glyph = (categoryGlyph[categoryKey] ?? 'cube') as IconName;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      accessibilityLabel={label}
      onPress={onPress}
      style={{ alignItems: 'center', width: 72, marginRight: 14 }}
    >
      <View
        style={{
          width: 60,
          height: 60,
          borderRadius: radius.lg,
          backgroundColor: bg,
          alignItems: 'center',
          justifyContent: 'center',
          borderWidth: active ? 2 : 0,
          borderColor: colors.primary,
        }}
      >
        <Ionicons name={glyph} size={26} color={fg} />
      </View>
      <Text numberOfLines={2} style={{ marginTop: 6, fontSize: 12.5, textAlign: 'center', color: active ? colors.text : colors.muted, fontFamily: active ? fonts.bold : fonts.semibold, lineHeight: 15 }}>
        {label}
      </Text>
    </Pressable>
  );
}
