import { Platform } from 'react-native';

/** Brand palette: orange / white / black — black surfaces, orange for the one action that matters, warm neutrals. */
export const colors = {
  ink: '#141414',
  text: '#141414',
  muted: '#6B6862',
  faint: '#9C9890',
  bg: '#F7F6F3',
  card: '#FFFFFF',
  line: '#E6E3DC',
  lineStrong: '#D8D4CB',
  green: '#141414',
  greenSoft: '#FDECE0',
  accent: '#141414',
  accentSoft: '#ECECEA',
  primary: '#F2541E',
  primaryText: '#FFFFFF',
  primaryPressed: '#C73E12',
  onGreen: '#FFFFFF',
  onGreenMuted: '#B9B7B1',
  danger: '#B3261E',
  dangerSoft: '#FBE2E0',
  ok: '#0F7B4F',
  okSoft: '#E4F4EC',
  warn: '#8A5A00',
  warnSoft: '#FFF4DB',
};

/** Rotation for category/item avatars, matching the design canvas's five accent families. */
export const avatarPalette = [
  { bg: '#FDECE0', fg: '#C73E12' },
  { bg: '#ECECEA', fg: '#141414' },
  { bg: '#FFF4DB', fg: '#8A5A00' },
  { bg: '#E4F4EC', fg: '#0F7B4F' },
  { bg: '#FBE2E0', fg: '#B3261E' },
] as const;

/** `IconKey` (packages/core) -> the Ionicons glyph name a product-without-a-photo tile shows. */
export const categoryGlyph: Record<string, string> = {
  snack: 'fast-food',
  drink: 'wine',
  dairy: 'water',
  grocery: 'basket',
  bakery: 'cafe',
  produce: 'nutrition',
  personalCare: 'sparkles',
  household: 'color-fill',
  spice: 'flame',
  egg: 'egg',
  generic: 'cube',
};

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 };
export const radius = { sm: 10, md: 12, lg: 14, pill: 999 };
export const fonts = {
  medium: Platform.select({ default: 'PlusJakartaSans_500Medium' }),
  semibold: Platform.select({ default: 'PlusJakartaSans_600SemiBold' }),
  bold: Platform.select({ default: 'PlusJakartaSans_700Bold' }),
  extrabold: Platform.select({ default: 'PlusJakartaSans_800ExtraBold' }),
};
export const type = {
  title: { fontSize: 22, fontWeight: '700' as const, fontFamily: fonts.bold, color: colors.text },
  heading: { fontSize: 17, fontWeight: '700' as const, fontFamily: fonts.bold, color: colors.text },
  body: { fontSize: 16, fontFamily: fonts.medium, color: colors.text },
  small: { fontSize: 13, fontFamily: fonts.medium, color: colors.muted },
  money: { fontVariant: ['tabular-nums' as const], fontWeight: '700' as const, fontFamily: fonts.bold, color: colors.text },
};
/** The phone layout is the product; on a wide browser window it is shown as a centred column. */
export const MAX_WIDTH = Platform.OS === 'web' ? 520 : undefined;
export const shadow = Platform.select({
  web: { boxShadow: '0 1px 2px rgba(20,32,27,0.08)' } as object,
  default: { elevation: 1 },
}) as object;
