import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View, type StyleProp, type TextInputProps, type TextStyle, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, fonts, radius, space, type } from '../theme';

type IconName = keyof typeof Ionicons.glyphMap;
export { Ionicons };
export type { IconName };

export function Button({
  title,
  onPress,
  kind = 'primary',
  disabled,
  icon,
  style,
  small,
}: {
  title: string;
  onPress: () => void;
  kind?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'dark';
  disabled?: boolean;
  icon?: IconName;
  style?: StyleProp<ViewStyle>;
  small?: boolean;
}) {
  const palette = {
    primary: { bg: colors.primary, fg: colors.primaryText, border: colors.primary },
    dark: { bg: colors.green, fg: colors.onGreen, border: colors.green },
    secondary: { bg: colors.card, fg: colors.green, border: colors.line },
    ghost: { bg: 'transparent', fg: colors.green, border: 'transparent' },
    danger: { bg: colors.dangerSoft, fg: colors.danger, border: colors.dangerSoft },
  }[kind];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        s.button,
        small && s.buttonSmall,
        { backgroundColor: pressed && kind === 'primary' ? colors.primaryPressed : palette.bg, borderColor: palette.border, opacity: disabled ? 0.4 : pressed ? 0.85 : 1 },
        style,
      ]}
    >
      {icon ? <Ionicons name={icon} size={small ? 18 : 20} color={palette.fg} style={{ marginRight: 8 }} /> : null}
      <Text style={[s.buttonText, small && { fontSize: 14 }, { color: palette.fg }]}>{title}</Text>
    </Pressable>
  );
}

export function IconButton({ icon, onPress, label, tint = colors.green, bg = colors.card }: { icon: IconName; onPress: () => void; label: string; tint?: string; bg?: string }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => [s.iconButton, { backgroundColor: bg, opacity: pressed ? 0.8 : 1 }]}>
      <Ionicons name={icon} size={22} color={tint} />
    </Pressable>
  );
}

export function Field({ label, hint, style, ...props }: TextInputProps & { label?: string; hint?: string }) {
  return (
    <View style={{ marginBottom: space.md }}>
      {label ? <Text style={s.label}>{label}</Text> : null}
      <TextInput placeholderTextColor={colors.faint} selectionColor={colors.green} {...props} style={[s.input, style]} />
      {hint ? <Text style={[type.small, { marginTop: 4 }]}>{hint}</Text> : null}
    </View>
  );
}

export function SearchBar({ right, ...props }: TextInputProps & { right?: ReactNode }) {
  return (
    <View style={s.search}>
      <Ionicons name="search" size={20} color={colors.faint} />
      <TextInput placeholderTextColor={colors.faint} selectionColor={colors.green} {...props} style={s.searchInput} />
      {right}
    </View>
  );
}

export function Chip({ title, active, onPress, icon }: { title: string; active: boolean; onPress: () => void; icon?: IconName }) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected: active }} onPress={onPress} style={[s.chip, active && { backgroundColor: colors.green, borderColor: colors.green }]}>
      {icon ? <Ionicons name={icon} size={16} color={active ? colors.onGreen : colors.muted} style={{ marginRight: 6 }} /> : null}
      <Text style={{ color: active ? colors.onGreen : colors.text, fontFamily: fonts.semibold, fontSize: 15 }}>{title}</Text>
    </Pressable>
  );
}

/** A group of rows on a white surface, with a plain title above. */
export function Section({ title, children, style, footer }: { title?: string; children: ReactNode; style?: StyleProp<ViewStyle>; footer?: string }) {
  return (
    <View style={[{ marginBottom: space.lg }, style]}>
      {title ? <Text style={s.sectionTitle}>{title}</Text> : null}
      <View style={s.group}>{children}</View>
      {footer ? <Text style={[type.small, { marginTop: 6, marginHorizontal: space.xs }]}>{footer}</Text> : null}
    </View>
  );
}

export function Row({ left, right, bold, muted, color, last }: { left: string; right?: string; bold?: boolean; muted?: boolean; color?: string; last?: boolean }) {
  return (
    <View style={[s.row, !last && s.rowLine]}>
      <Text style={[s.rowText, muted && { color: colors.muted }, bold && { fontFamily: fonts.bold }]}>{left}</Text>
      {right !== undefined ? <Text style={[s.rowText, type.money, bold ? null : { fontFamily: fonts.medium }, color ? { color } : null]}>{right}</Text> : null}
    </View>
  );
}

export function Pill({ text, tone = 'neutral', icon }: { text: string; tone?: 'neutral' | 'ok' | 'warn' | 'danger' | 'onGreen'; icon?: IconName }) {
  const t = {
    neutral: { bg: colors.bg, fg: colors.muted },
    ok: { bg: colors.okSoft, fg: colors.ok },
    warn: { bg: colors.warnSoft, fg: colors.warn },
    danger: { bg: colors.dangerSoft, fg: colors.danger },
    onGreen: { bg: 'rgba(255,255,255,0.14)', fg: colors.onGreen },
  }[tone];
  return (
    <View style={[s.pill, { backgroundColor: t.bg }]}>
      {icon ? <Ionicons name={icon} size={13} color={t.fg} style={{ marginRight: 4 }} /> : null}
      <Text style={{ color: t.fg, fontSize: 12.5, fontFamily: fonts.bold }}>{text}</Text>
    </View>
  );
}

export function EmptyState({ icon, title, hint, children }: { icon: IconName; title: string; hint?: string; children?: ReactNode }) {
  return (
    <View style={{ alignItems: 'center', paddingVertical: space.xxl, paddingHorizontal: space.xl }}>
      <View style={s.emptyIcon}>
        <Ionicons name={icon} size={30} color={colors.accent} />
      </View>
      <Text style={[type.heading, { textAlign: 'center' }]}>{title}</Text>
      {hint ? <Text style={[type.small, { textAlign: 'center', marginTop: 4, fontSize: 14 }]}>{hint}</Text> : null}
      {children}
    </View>
  );
}

export function Avatar({ name }: { name: string }) {
  const initial = (name.trim()[0] ?? '?').toUpperCase();
  return (
    <View style={s.avatar}>
      <Text style={{ color: colors.accent, fontFamily: fonts.extrabold, fontSize: 16 }}>{initial}</Text>
    </View>
  );
}

export function Message({ tone, text }: { tone: 'ok' | 'warn' | 'danger'; text: string }) {
  const t = { ok: [colors.okSoft, colors.ok, 'checkmark-circle'], warn: [colors.warnSoft, colors.warn, 'alert-circle'], danger: [colors.dangerSoft, colors.danger, 'close-circle'] }[tone] as [string, string, IconName];
  return (
    <View style={[s.message, { backgroundColor: t[0] }]}>
      <Ionicons name={t[2]} size={18} color={t[1]} style={{ marginRight: 8, marginTop: 1 }} />
      <Text style={{ color: t[1], flex: 1, fontSize: 14.5, fontFamily: fonts.semibold }}>{text}</Text>
    </View>
  );
}

export const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  pad: { padding: space.lg },
  muted: { color: colors.muted } as TextStyle,
  button: { minHeight: 52, paddingHorizontal: space.lg, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', borderWidth: 1 },
  buttonSmall: { minHeight: 40, paddingHorizontal: space.md, borderRadius: radius.sm },
  buttonText: { fontSize: 17, fontFamily: fonts.bold },
  iconButton: { width: 48, height: 48, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.lineStrong },
  label: { color: colors.muted, marginBottom: 6, fontSize: 14, fontFamily: fonts.semibold },
  input: { backgroundColor: colors.card, borderColor: colors.lineStrong, borderWidth: 1, borderRadius: radius.md, paddingHorizontal: space.md, minHeight: 48, fontSize: 16, fontFamily: fonts.medium, color: colors.text },
  search: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.card, borderRadius: radius.md, borderWidth: 1, borderColor: colors.lineStrong, paddingLeft: space.md, paddingRight: 4, minHeight: 48, flex: 1 },
  searchInput: { flex: 1, fontSize: 16, fontFamily: fonts.medium, color: colors.text, paddingHorizontal: space.sm, minHeight: 46, ...({ outlineStyle: 'none' } as object) },
  chip: { flexDirection: 'row', alignItems: 'center', minHeight: 44, paddingHorizontal: 14, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.lineStrong, backgroundColor: colors.card, marginRight: space.sm, marginBottom: space.sm },
  sectionTitle: { fontSize: 14, fontFamily: fonts.bold, color: colors.muted, marginBottom: 6, marginLeft: space.xs },
  group: { backgroundColor: colors.card, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.line, paddingHorizontal: space.lg, overflow: 'hidden' },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 48, paddingVertical: 10 },
  rowLine: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  rowText: { fontSize: 16, fontFamily: fonts.medium, color: colors.text },
  pill: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, paddingVertical: 4, borderRadius: radius.pill, alignSelf: 'flex-start' },
  emptyIcon: { width: 64, height: 64, borderRadius: 32, backgroundColor: colors.accentSoft, alignItems: 'center', justifyContent: 'center', marginBottom: space.md },
  avatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.accentSoft, alignItems: 'center', justifyContent: 'center', marginRight: space.md },
  message: { flexDirection: 'row', padding: space.md, borderRadius: radius.md, marginBottom: space.md },
});
