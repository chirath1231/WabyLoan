import { useEffect, useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../api/client';
import { useApplication } from '../context/ApplicationContext';
import { Button, Icon, Note, T } from '../components/ui';
import { colors, radius } from '../theme/theme';
import { LOAN_TYPE_META, loanTypeShort } from '../lib/loan';

const IMAGES = {
  hero: require('../../assets/images/hero.jpg'),
  'guide-housing': require('../../assets/images/guide-housing.jpg'),
  'guide-atm': require('../../assets/images/guide-atm.jpg'),
  'guide-piggy': require('../../assets/images/guide-piggy.jpg'),
};

const GUIDES = [
  { tag: 'Home loans · 5 min read', title: 'First home? Your housing loan checklist', image: 'guide-housing' },
  { tag: 'Fees · 4 min read', title: 'The hidden charges that make “cheap” loans expensive', image: 'guide-atm' },
  { tag: 'Saving · 3 min read', title: 'How a bigger down payment cuts your total cost', image: 'guide-piggy' },
];

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

export default function HomeScreen({ navigation }) {
  const insets = useSafeAreaInsets();
  const { master, update, reloadMaster, unlock } = useApplication();
  const [lenders, setLenders] = useState(null);
  useEffect(() => { api.banks().then((b) => Array.isArray(b) && setLenders(b.length)).catch(() => {}); }, []);

  const start = (code) => {
    if (code) update({ loanCategory: code, termYears: code === 'housing' ? 20 : 5 });
    navigation.navigate('AboutYou');
  };
  // Tiles in the design's order; anything the admin added later is appended.
  const order = ['personal', 'housing', 'vehicle', 'education', 'business', 'pension'];
  const rank = (c) => (order.includes(c.Code) ? order.indexOf(c.Code) : 99);
  const cats = [...master.loanCategories].sort((a, b) => rank(a) - rank(b));
  const rows = [cats.slice(0, 3), cats.slice(3, 6)].filter((r) => r.length);

  return (
    <ScrollView style={{ backgroundColor: colors.bg }} contentContainerStyle={[st.content, { paddingTop: insets.top + 8 }]}>
      <View style={st.topBar}>
        <View style={st.brand}>
          <View style={st.logo}><T weight="bold" size={18} color="#fff">W</T></View>
          <View>
            <T weight="bold" size={18}>WabyLoan</T>
            <T size={12} color={colors.muted}>{unlock?.fullName ? `${greeting()}, ${unlock.fullName.split(' ')[0]}` : greeting()}</T>
          </View>
        </View>
        <View style={st.bell}><Icon name="icon-bell" size={20} /></View>
      </View>

      <View style={st.hero}>
        <Image source={IMAGES.hero} style={st.heroImg} accessibilityIgnoresInvertColors />
        <View style={st.eyebrow}><T weight="semibold" size={12} color="#fff">{lenders ? `${lenders} lenders compared in 60 seconds` : 'Every lender compared in 60 seconds'}</T></View>
        <T weight="bold" size={24} color="#fff" style={{ lineHeight: 30 }}>Find the most cost-effective loan for you</T>
        <T size={14} color="rgba(255,255,255,0.85)" style={{ lineHeight: 20 }}>We rank every offer by the total amount you’ll repay — interest, processing fees and charges included.</T>
        <Button label="Start comparing" variant="light" onPress={() => start()} />
      </View>

      <View style={{ gap: 12 }}>
        <T weight="semibold" size={16}>What do you need a loan for?</T>
        {master.error && (
          <View style={{ gap: 8 }}>
            <Note tone="red">Couldn’t load loan types: {master.error}</Note>
            <Button label="Try again" variant="secondary" onPress={reloadMaster} />
          </View>
        )}
        {rows.map((row, i) => (
          <View key={i} style={{ flexDirection: 'row', gap: 12 }}>
            {row.map((c) => (
              <Pressable key={c.Code} accessibilityRole="button" accessibilityState={{ disabled: !c.IsEnabled }} disabled={!c.IsEnabled} onPress={() => start(c.Code)}
                style={({ pressed }) => [st.tile, !c.IsEnabled && { opacity: 0.5 }, pressed && { opacity: 0.8 }]}>
                <View style={st.tileIcon}><Icon name={`icon-${LOAN_TYPE_META[c.Code]?.icon || 'leasing'}`} size={20} /></View>
                <T weight="medium" size={13}>{loanTypeShort(c.Code, c.Label)}</T>
                {!c.IsEnabled && <T size={10} color={colors.muted}>Coming soon</T>}
              </Pressable>
            ))}
            {row.length < 3 && Array.from({ length: 3 - row.length }).map((_, k) => <View key={`f${k}`} style={{ flex: 1 }} />)}
          </View>
        ))}
      </View>

      <View style={st.insight}>
        <Icon name="icon-info-amber" size={22} />
        <View style={{ flex: 1, gap: 4 }}>
          <T weight="semibold" size={14} color={colors.amberInk}>Lowest rate ≠ cheapest loan</T>
          <T size={13} color={colors.amberInk} style={{ lineHeight: 19 }}>A loan with a lower rate but high processing fees can cost more overall. That’s why we compare total cost, not just the headline rate.</T>
        </View>
      </View>

      <View style={{ gap: 12 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <T weight="semibold" size={16}>Loan guides</T>
          <T weight="semibold" size={13} color={colors.blue}>See all</T>
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 12 }} style={{ marginHorizontal: -24 }}>
          <View style={{ width: 12 }} />
          {GUIDES.map((g) => (
            <View key={g.title} style={st.guide}>
              <Image source={IMAGES[g.image]} style={{ width: '100%', height: 130 }} />
              <View style={{ padding: 12, gap: 4 }}>
                <T weight="semibold" size={11} color={colors.blue}>{g.tag}</T>
                <T weight="semibold" size={14} style={{ lineHeight: 19 }}>{g.title}</T>
              </View>
            </View>
          ))}
          <View style={{ width: 12 }} />
        </ScrollView>
      </View>

      <View style={st.stats}>
        <Stat value={lenders ? String(lenders) : '—'} label="Lenders compared" />
        <Stat value="LKR 0" label="Cost to use" />
        <Stat value="No impact" label="On credit score" />
      </View>
    </ScrollView>
  );
}

function Stat({ value, label }) {
  return (
    <View style={{ flex: 1, alignItems: 'center', gap: 2 }}>
      <T weight="bold" size={16} color={colors.blue}>{value}</T>
      <T size={11} color={colors.muted}>{label}</T>
    </View>
  );
}

const st = StyleSheet.create({
  content: { paddingHorizontal: 24, paddingBottom: 24, gap: 24 },
  topBar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  logo: { width: 36, height: 36, borderRadius: 10, backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center' },
  bell: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#fff', borderWidth: 1, borderColor: colors.line, alignItems: 'center', justifyContent: 'center' },
  hero: { backgroundColor: colors.blue, borderRadius: radius.xl, padding: 20, gap: 12 },
  heroImg: { width: '100%', height: 150, borderRadius: radius.md },
  eyebrow: { alignSelf: 'flex-start', backgroundColor: 'rgba(255,255,255,0.16)', borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 5 },
  tile: { flex: 1, backgroundColor: '#fff', borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, paddingVertical: 14, paddingHorizontal: 8, alignItems: 'center', gap: 8 },
  tileIcon: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.blue50, alignItems: 'center', justifyContent: 'center' },
  insight: { flexDirection: 'row', gap: 12, backgroundColor: colors.amber50, borderRadius: radius.lg, padding: 16 },
  guide: { width: 240, backgroundColor: '#fff', borderWidth: 1, borderColor: colors.line, borderRadius: radius.lg, overflow: 'hidden' },
  stats: { flexDirection: 'row', backgroundColor: '#fff', borderWidth: 1, borderColor: colors.line, borderRadius: radius.lg, paddingVertical: 16, paddingHorizontal: 8 },
});
