import { Platform } from 'react-native';

/** Counter palette: navy surfaces, emerald for the one action that matters, cool neutrals, an amber accent for udhaar. */
export const colors = {
  ink: '#14213D',
  text: '#14213D',
  muted: '#5B6577',
  faint: '#8B93A3',
  bg: '#F3F5F8',
  card: '#FFFFFF',
  line: '#E3E7EE',
  lineStrong: '#D5DAE3',
  green: '#14213D',
  greenSoft: '#E7EEFB',
  accent: '#1F4FA3',
  accentSoft: '#E7EEFB',
  primary: '#0F7B4F',
  primaryText: '#FFFFFF',
  primaryPressed: '#0C6A43',
  onGreen: '#FFFFFF',
  onGreenMuted: '#C9D1E0',
  danger: '#B3261E',
  dangerSoft: '#FBE2E0',
  ok: '#0F7B4F',
  okSoft: '#E4F4EC',
  warn: '#8A5A00',
  warnSoft: '#FFF4DB',
};

/** Rotation for category/item avatars, matching the design canvas's five accent families. */
export const avatarPalette = [
  { bg: '#FFF4DB', fg: '#8A5A00' },
  { bg: '#E4F4EC', fg: '#0F7B4F' },
  { bg: '#E7EEFB', fg: '#1F4FA3' },
  { bg: '#EDE9FB', fg: '#4B2FA3' },
  { bg: '#FBE8F1', fg: '#9B1C5A' },
] as const;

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
