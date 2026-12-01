import { useState } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import { Icon, T } from './ui';
import { colors, radius, shadow } from '../theme/theme';
import { formatLKR, formatRate, initials } from '../lib/format';

export function Avatar({ name, logoUrl, size = 44 }) {
  const [broken, setBroken] = useState(false);
  return (
    <View style={[st.avatar, { width: size, height: size, borderRadius: size / 2 }]}>
      {logoUrl && !broken
        ? <Image source={{ uri: logoUrl }} style={{ width: size, height: size, backgroundColor: '#fff' }} resizeMode="contain" onError={() => setBroken(true)} />
        : <T weight="bold" size={15} color={colors.blue}>{initials(name)}</T>}
    </View>
  );
}

/** The Figma "Loan Offer Card" (Type = Best match | Standard). */
export function OfferCard({ offer, best, savings, onPress }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${offer.bankName}, ${formatRate(offer.rate)}, total ${formatLKR(offer.totalRepayable)}`} onPress={onPress}
      style={({ pressed }) => [st.card, best && [st.best, shadow.best], pressed && { opacity: 0.9 }]}>
      {best && (
        <View style={st.badgeRow}>
          <View style={st.bestPill}><Icon name="icon-star-white" size={12} /><T weight="semibold" size={12} color="#fff">Best match</T></View>
          {savings > 0 && <T weight="semibold" size={12} color={colors.green}>Save {formatLKR(savings)}</T>}
        </View>
      )}
      <View style={st.head}>
        <Avatar name={offer.bankName} logoUrl={offer.bankLogoUrl} />
        <View style={{ flex: 1, gap: 2 }}>
          <T weight="semibold" size={16} numberOfLines={1}>{offer.bankName}</T>
          <T size={13} color={colors.muted} numberOfLines={1}>{offer.productName}</T>
        </View>
        <View style={{ alignItems: 'flex-end', gap: 2 }}>
          <T weight="medium" size={11} color={colors.muted}>Interest rate</T>
          <T weight="bold" size={16}>{formatRate(offer.rate)}</T>
        </View>
      </View>
      <View style={st.divider} />
      <View style={st.stats}>
        <Stat label="Monthly EMI" value={formatLKR(offer.monthlyEmi)} />
        <Stat label="Fees" value={formatLKR(offer.fees)} />
        <Stat label="Total repayable" value={formatLKR(offer.totalRepayable)} strong color={best ? colors.green : colors.ink} />
      </View>
      {offer.partial && <T size={12} color={colors.amberInk}>Lends up to {formatLKR(offer.maxLoan)} — less than you asked for</T>}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
        <T weight="semibold" size={13} color={colors.blue}>View cost breakdown</T>
        <Icon name="icon-chevron-right" size={16} />
      </View>
    </Pressable>
  );
}

function Stat({ label, value, strong, color = colors.ink }) {
  return (
    <View style={{ gap: 3 }}>
      <T weight="medium" size={11} color={colors.muted}>{label}</T>
      <T weight={strong ? 'bold' : 'semibold'} size={13} color={color}>{value}</T>
    </View>
  );
}

export function LockedOfferCard({ offer }) {
  return (
    <View style={[st.card, { flexDirection: 'row', alignItems: 'center', gap: 12 }]}>
      <View style={{ opacity: 0.6 }}><Avatar name={offer.bankName} logoUrl={offer.bankLogoUrl} /></View>
      <View style={{ flex: 1 }}>
        <T weight="semibold" size={15}>{offer.bankName}</T>
        <T size={12} color={colors.muted}>Offer hidden · verify your phone to see it</T>
      </View>
      <Icon name="icon-lock" size={16} />
    </View>
  );
}

const st = StyleSheet.create({
  card: { backgroundColor: '#fff', borderWidth: 1, borderColor: colors.line, borderRadius: radius.lg, padding: 16, gap: 14 },
  best: { borderWidth: 2, borderColor: colors.green, padding: 15 },
  badgeRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  bestPill: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: colors.green, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 5 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatar: { backgroundColor: colors.blue50, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  divider: { height: 1, backgroundColor: colors.line },
  stats: { flexDirection: 'row', justifyContent: 'space-between' },
});
