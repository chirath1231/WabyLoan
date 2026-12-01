import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, StyleSheet, View } from 'react-native';
import { useApplication } from '../context/ApplicationContext';
import { LockedOfferCard, OfferCard } from '../components/OfferCard';
import { UnlockSheet } from '../components/UnlockSheet';
import { Button, Icon, Note, RoundButton, Screen, Segmented, T, ToggleCard } from '../components/ui';
import { colors, radius } from '../theme/theme';
import { formatLKR, formatLKRShort } from '../lib/format';
import { SORTS, loanTypeShort, requestedAmount } from '../lib/loan';

export function requirementSummary(app, master) {
  const sector = master.sectors.find((s) => s.Code === app.sector)?.Label;
  return [loanTypeShort(app.loanCategory), formatLKRShort(requestedAmount(app)), `${app.termYears} year${app.termYears > 1 ? 's' : ''}`, sector].filter(Boolean).join(' · ');
}

export default function ResultsScreen({ navigation, route }) {
  const { app, master, evaluation: ev, evaluate, unlock } = useApplication();
  const [sort, setSort] = useState('total');
  const [filters, setFilters] = useState({ noGuarantor: false, fixedOnly: false });
  const [showFilters, setShowFilters] = useState(false);
  const [showUnlock, setShowUnlock] = useState(false);

  // Opened from the Compare tab (or after unlocking): make sure the results match the current answers.
  useEffect(() => { evaluate(false); }, [evaluate]);

  const best = ev.offers?.[0];
  const visible = useMemo(() => {
    const list = (ev.offers || []).filter((o) => (!filters.noGuarantor || String(o.guarantorRequired) === '0') && (!filters.fixedOnly || o.rateType === 'fixed'));
    return [...list].sort(SORTS.find((x) => x.key === sort).fn);
  }, [ev.offers, sort, filters]);
  const comparable = (ev.offers || []).filter((o) => !o.partial);
  const avg = comparable.length > 1 ? comparable.reduce((s, o) => s + o.totalRepayable, 0) / comparable.length : 0;
  const savings = best && !best.partial && avg ? Math.round(avg - best.totalRepayable) : 0;
  const totalOffers = (ev.offers?.length || 0) + (ev.gate?.hiddenOfferCount || 0);
  const locked = ev.gate?.locked && !unlock;

  const open = (o) => navigation.navigate('Breakdown', { key: o.key });

  return (
    <Screen
      title="Your best matches"
      subtitle="Ranked by total amount you’ll repay"
      onBack={route.params?.fromTab ? undefined : () => navigation.goBack()}
      right={<RoundButton icon="icon-filters" label="Filters" active={filters.noGuarantor || filters.fixedOnly} onPress={() => setShowFilters(true)} />}
    >
      <Pressable accessibilityRole="button" onPress={() => navigation.navigate('AboutYou')} style={st.summary}>
        <T weight="medium" size={13} style={{ flex: 1 }}>{requirementSummary(app, master)}</T>
        <Icon name="icon-edit" size={14} /><T weight="semibold" size={13} color={colors.blue}>Edit</T>
      </Pressable>

      {ev.loading && <View style={{ paddingVertical: 48, alignItems: 'center', gap: 12 }}><ActivityIndicator color={colors.blue} size="large" /><T color={colors.muted}>Comparing every lender…</T></View>}
      {!!ev.error && (
        <View style={{ gap: 12 }}>
          <Note tone="red">{ev.error}</Note>
          <Button label="Try again" onPress={() => evaluate(true)} />
        </View>
      )}

      {!ev.loading && !ev.error && ev.offers && (
        <>
          <Segmented value={sort} onChange={setSort} options={SORTS.map((x) => ({ value: x.key, label: x.label }))} />
          <T size={12} color={colors.muted}>{totalOffers} offer{totalOffers === 1 ? '' : 's'} found{locked ? ` · showing top ${ev.offers.length}` : ''}</T>

          {visible.length === 0 && (
            <View style={{ gap: 12 }}>
              <Note tone="amber">{ev.offers.length ? 'No offers match these filters.' : 'No lender can offer this loan yet. Try a longer repayment period, a smaller amount, or check your income.'}</Note>
              {!ev.offers.length && <Button label="Change loan details" variant="secondary" onPress={() => navigation.navigate('LoanDetails')} />}
            </View>
          )}

          {visible.map((o) => {
            const insight = best && o !== best && !o.partial && !best.partial && o.rate < best.rate && o.totalRepayable > best.totalRepayable
              ? `Lower rate, but ${formatLKR(o.fees)} in fees makes it ${formatLKR(o.totalRepayable - best.totalRepayable)} more expensive overall.` : null;
            return (
              <View key={o.key} style={{ gap: 8 }}>
                <OfferCard offer={o} best={o === best && !o.partial} savings={o === best ? savings : 0} onPress={() => open(o)} />
                {insight && <Note tone="amber">{insight}</Note>}
              </View>
            );
          })}

          {locked && (
            <>
              <Button label={`See all ${totalOffers} offers`} variant="secondary" onPress={() => setShowUnlock(true)} />
              {ev.locked.slice(0, 3).map((o) => <LockedOfferCard key={o.bankId} offer={o} />)}
            </>
          )}

          {ev.ineligible?.length > 0 && (
            <View style={{ gap: 8 }}>
              <T weight="semibold" size={14}>Why some lenders aren’t shown</T>
              {ev.ineligible.slice(0, 8).map((r, i) => (
                <View key={`${r.bankId}-${i}`} style={st.inel}>
                  <T weight="semibold" size={13}>{r.bankName} · {r.productName}</T>
                  <T size={12} color={colors.muted}>{r.reason}</T>
                </View>
              ))}
            </View>
          )}

          <T size={11} color={colors.muted} style={{ lineHeight: 16 }}>Figures are indicative and based on lender-published rates. Final terms depend on the lender’s approval.</T>
        </>
      )}

      <UnlockSheet visible={showUnlock} onClose={() => setShowUnlock(false)} onUnlocked={(u) => evaluate(true, u.token)} />
      <Modal visible={showFilters} transparent animationType="fade" onRequestClose={() => setShowFilters(false)}>
        <Pressable style={st.backdrop} onPress={() => setShowFilters(false)}>
          <Pressable style={st.filterCard} onPress={() => {}}>
            <T weight="bold" size={18}>Filter offers</T>
            <ToggleCard title="No guarantor needed" description="Only show loans you can get without a guarantor." value={filters.noGuarantor} onChange={(v) => setFilters((f) => ({ ...f, noGuarantor: v }))} />
            <ToggleCard title="Fixed rate only" description="Hide offers whose best rate is variable." value={filters.fixedOnly} onChange={(v) => setFilters((f) => ({ ...f, fixedOnly: v }))} />
            <Button label="Done" onPress={() => setShowFilters(false)} />
          </Pressable>
        </Pressable>
      </Modal>
    </Screen>
  );
}

const st = StyleSheet.create({
  summary: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#fff', borderWidth: 1, borderColor: colors.line, borderRadius: radius.sm, paddingHorizontal: 14, paddingVertical: 10, marginTop: -8 },
  inel: { backgroundColor: '#fff', borderWidth: 1, borderColor: colors.line, borderRadius: radius.sm, padding: 12, gap: 2 },
  backdrop: { flex: 1, backgroundColor: 'rgba(14,23,38,0.45)', justifyContent: 'center', padding: 24 },
  filterCard: { backgroundColor: colors.bg, borderRadius: 20, padding: 20, gap: 14 },
});
