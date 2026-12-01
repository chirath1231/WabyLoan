import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Switch as RNSwitch, Text, TextInput, View } from 'react-native';
import { SvgXml } from 'react-native-svg';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ICONS } from '../theme/icons';
import { colors, font, radius, shadow } from '../theme/theme';
import { formatNumber, parseMoney } from '../lib/format';

/** A Figma icon. `color` recolours its strokes (used for active / inactive tab icons). */
export function Icon({ name, size = 16, color }) {
  let xml = ICONS[name];
  if (!xml) return null;
  if (color) xml = xml.replace(/stroke="#[0-9a-f]{6}"/gi, `stroke="${color}"`);
  return <SvgXml xml={xml} width={size} height={size} />;
}

export function T({ style, weight = 'regular', size = 14, color = colors.ink, ...rest }) {
  return <Text {...rest} style={[{ fontFamily: font[weight], fontSize: size, color }, style]} />;
}

/** Screen with the Figma header: round back button, title + subtitle, optional right action and progress bars. */
export function Screen({ title, subtitle, onBack, right, step, children, footer, scrollRef }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top }}>
      {title != null && (
        <View style={s.header}>
          {onBack && <RoundButton icon="icon-back" label="Go back" onPress={onBack} />}
          <View style={{ flex: 1 }}>
            <T weight="semibold" size={18}>{title}</T>
            {!!subtitle && <T size={12} color={colors.muted} style={{ marginTop: 2 }}>{subtitle}</T>}
          </View>
          {right}
        </View>
      )}
      {step != null && (
        <View style={s.progress} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 3, now: step }}>
          {[1, 2, 3].map((n) => <View key={n} style={[s.progressBar, { backgroundColor: n <= step ? colors.blue : colors.line }]} />)}
        </View>
      )}
      <ScrollView ref={scrollRef} contentContainerStyle={[s.content, { paddingBottom: 32 + (footer ? 0 : insets.bottom) }]} keyboardShouldPersistTaps="handled">
        {children}
      </ScrollView>
      {footer}
    </View>
  );
}

export function RoundButton({ icon, label, onPress, active }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} hitSlop={6}
      style={({ pressed }) => [s.round, active && { backgroundColor: colors.blue50, borderColor: colors.blue }, pressed && { opacity: 0.7 }]}>
      <Icon name={icon} size={20} />
    </Pressable>
  );
}

export function Button({ label, onPress, variant = 'primary', disabled, loading, style }) {
  const v = { primary: [s.btnPrimary, '#fff'], secondary: [s.btnSecondary, colors.blue], light: [s.btnLight, colors.blue] }[variant];
  return (
    <Pressable accessibilityRole="button" disabled={disabled || loading} onPress={onPress}
      style={({ pressed }) => [s.btn, v[0], (disabled || loading) && { opacity: 0.55 }, pressed && { opacity: 0.85 }, style]}>
      {loading ? <ActivityIndicator color={v[1]} /> : <T weight="semibold" size={16} color={v[1]}>{label}</T>}
    </Pressable>
  );
}

export function Chip({ label, selected, onPress, disabled }) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected: !!selected, disabled: !!disabled }} disabled={disabled} onPress={onPress}
      style={[s.chip, selected && { backgroundColor: colors.blue, borderColor: colors.blue }, disabled && { opacity: 0.45 }]}>
      <T weight="medium" size={14} color={selected ? '#fff' : colors.ink}>{label}</T>
    </Pressable>
  );
}

export function OptionCard({ label, selected, onPress }) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected: !!selected }} onPress={onPress}
      style={[s.option, selected && { backgroundColor: colors.blue50, borderColor: colors.blue, borderWidth: 1.5 }]}>
      <T weight="semibold" size={14} color={selected ? colors.blue : colors.ink}>{label}</T>
    </Pressable>
  );
}

export function Field({ label, hint, error, children, small }) {
  return (
    <View style={{ gap: small ? 6 : 9 }}>
      {(label || hint) && (
        <View style={s.fieldHead}>
          {!!label && <T weight={small ? 'medium' : 'semibold'} size={small ? 12 : 14} color={small ? colors.muted : colors.ink}>{label}</T>}
          {!!hint && <T size={12} color={colors.muted}>{hint}</T>}
        </View>
      )}
      {children}
      {!!error && <T weight="medium" size={13} color={colors.danger}>{error}</T>}
    </View>
  );
}

export function MoneyInput({ value, onChange, accessibilityLabel }) {
  const [text, setText] = useState(value ? formatNumber(value) : '');
  useEffect(() => {
    if (parseMoney(text) !== (Number(value) || 0)) setText(value ? formatNumber(value) : '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <View style={s.input}>
      <T weight="medium" size={15} color={colors.muted}>LKR</T>
      <TextInput style={s.inputText} keyboardType="number-pad" placeholder="0" placeholderTextColor={colors.muted} value={text} accessibilityLabel={accessibilityLabel}
        onChangeText={(t) => { const n = parseMoney(t); setText(t === '' ? '' : formatNumber(n)); onChange(n); }} />
    </View>
  );
}

export function NumberInput({ value, onChange, suffix, placeholder, accessibilityLabel }) {
  return (
    <View style={s.input}>
      <TextInput style={s.inputText} keyboardType="number-pad" placeholder={placeholder} placeholderTextColor={colors.muted} accessibilityLabel={accessibilityLabel}
        value={value === '' || value == null ? '' : String(value)} onChangeText={(t) => onChange(t === '' ? '' : Number(t.replace(/[^0-9]/g, '')))} />
      {!!suffix && <T size={14} color={colors.muted}>{suffix}</T>}
    </View>
  );
}

export function TextField(props) {
  return <View style={s.input}><TextInput style={s.inputText} placeholderTextColor={colors.muted} {...props} /></View>;
}

export function ToggleCard({ title, description, value, onChange, children }) {
  return (
    <View style={s.toggleCard}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View style={{ flex: 1, gap: 2 }}>
          <T weight="semibold" size={14}>{title}</T>
          <T size={12} color={colors.muted} style={{ lineHeight: 17 }}>{description}</T>
        </View>
        <RNSwitch value={!!value} onValueChange={onChange} accessibilityLabel={title}
          trackColor={{ false: colors.lineStrong, true: colors.blue }} thumbColor="#fff" ios_backgroundColor={colors.lineStrong} />
      </View>
      {value && children}
    </View>
  );
}

export function Segmented({ options, value, onChange }) {
  return (
    <View style={s.segmented} accessibilityRole="tablist">
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable key={String(o.value)} accessibilityRole="tab" accessibilityState={{ selected: on }} onPress={() => onChange(o.value)} style={[s.segment, on && [s.segmentOn, shadow.sm]]}>
            {o.icon && <Icon name={o.icon} size={15} />}
            <T weight={on ? 'semibold' : 'medium'} size={13} color={on ? colors.ink : colors.muted}>{o.label}</T>
          </Pressable>
        );
      })}
    </View>
  );
}

const NOTE = {
  blue: [colors.blue50, colors.blue, 'icon-info-blue'],
  green: [colors.green50, colors.green, 'icon-shield-green-16'],
  amber: [colors.amber50, colors.amberInk, 'icon-info-amber-16'],
  red: [colors.danger50, colors.danger, 'icon-info-amber-16'],
};
export function Note({ tone = 'blue', children, icon }) {
  const [bg, fg, ic] = NOTE[tone];
  return (
    <View style={[s.note, { backgroundColor: bg }]} accessibilityRole={tone === 'red' ? 'alert' : undefined}>
      <Icon name={icon || ic} size={16} />
      <T weight="medium" size={12.5} color={fg} style={{ flex: 1, lineHeight: 18 }}>{children}</T>
    </View>
  );
}

export function Card({ style, children }) {
  return <View style={[s.card, style]}>{children}</View>;
}

export const s = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 24, paddingVertical: 8 },
  progress: { flexDirection: 'row', gap: 6, paddingHorizontal: 24, paddingTop: 8 },
  progressBar: { flex: 1, height: 6, borderRadius: 3 },
  content: { paddingHorizontal: 24, paddingTop: 20, gap: 22 },
  round: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#fff', borderWidth: 1, borderColor: colors.line, alignItems: 'center', justifyContent: 'center' },
  btn: { height: 52, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20 },
  btnPrimary: { backgroundColor: colors.blue },
  btnSecondary: { backgroundColor: '#fff', borderWidth: 1, borderColor: colors.line },
  btnLight: { backgroundColor: '#fff' },
  chip: { borderWidth: 1, borderColor: colors.line, backgroundColor: '#fff', borderRadius: radius.pill, paddingHorizontal: 16, paddingVertical: 10 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  option: { flex: 1, borderWidth: 1, borderColor: colors.line, backgroundColor: '#fff', borderRadius: radius.sm, paddingHorizontal: 14, paddingVertical: 13 },
  fieldHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  input: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#fff', borderWidth: 1, borderColor: colors.line, borderRadius: radius.sm, paddingHorizontal: 16, minHeight: 50 },
  inputText: { flex: 1, fontFamily: font.semibold, fontSize: 15, color: colors.ink, paddingVertical: 13 },
  toggleCard: { backgroundColor: '#fff', borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, padding: 16, gap: 14 },
  segmented: { flexDirection: 'row', gap: 4, padding: 4, backgroundColor: colors.segmented, borderRadius: radius.sm },
  segment: { flex: 1, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', paddingVertical: 10, borderRadius: 9 },
  segmentOn: { backgroundColor: '#fff' },
  note: { flexDirection: 'row', gap: 10, alignItems: 'flex-start', borderRadius: radius.sm, paddingHorizontal: 14, paddingVertical: 12 },
  card: { backgroundColor: '#fff', borderWidth: 1, borderColor: colors.line, borderRadius: radius.lg },
  row: { flexDirection: 'row', gap: 10 },
});
