import { useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { api } from '../api/client';
import { useApplication } from '../context/ApplicationContext';
import { UnlockSheet } from '../components/UnlockSheet';
import { Button, Card, Icon, Note, RoundButton, Screen, T } from '../components/ui';
import { colors, radius } from '../theme/theme';
import { formatLKR, formatRate } from '../lib/format';
import { documentsFor, incomeTotals, leadProfile, requestedAmount } from '../lib/loan';

const pct = (a, b) => (b > 0 ? Math.round((a / b) * 100) : 0);

function bullets(offer, offers, app) {
  const out = [];
  const comparable = offers.filter((o) => !o.partial);
  if (offers[0]?.key === offer.key && comparable.length > 1) {
    const avg = comparable.reduce((s, o) => s + o.totalRepayable, 0) / comparable.length;
    out.push(`Lowest total repayable of ${comparable.length} offers — ${formatLKR(avg - offer.totalRepayable)} below average`);
  } else if (offers[0] && offers[0].key !== offer.key) {
    out.push(`${formatLKR(offer.totalRepayable - offers[0].totalRepayable)} more than your best match over the full term`);
  }
  if (offer.insuranceRequired === 'none' && offer.collateralRequired === 'none') out.push('No compulsory insurance or collateral');
  else if (offer.insuranceRequired === 'none') out.push('No compulsory insurance');
  if (String(offer.guarantorRequired) === '0') out.push('No guarantors required');
  const net = incomeTotals(app).net;
  if (net > 0) { const share = pct(offer.monthlyEmi, net); out.push(`EMI is ${share}% of your income${share <= 40 ? ', within a healthy range' : ' — make sure it fits your budget'}`); }
  return out;
}

export default function BreakdownScreen({ navigation, route }) {
  const { app, evaluation, saved, toggleSaved, unlock } = useApplication();
  const offers = evaluation.offers || [];
  const offer = offers.find((o) => o.key === route.params?.key) || saved.find((o) => o.key === route.params?.key);
  const [showUnlock, setShowUnlock] = useState(false);
  const [apply, setApply] = useState({ busy: false, done: false, error: '' });

  if (!offer) {
    return (
      <Screen title="Cost breakdown" onBack={() => navigation.goBack()}>
        <Note tone="amber">This offer is no longer available. Run your comparison again to see current offers.</Note>
      </Screen>
    );
  }

  const isSaved = saved.some((o) => o.key === offer.key);
  const isBest = offers[0]?.key === offer.key && !offer.partial;
  const total = offer.totalRepayable;
  const parts = [
    { label: 'Principal', value: offer.principal, color: colors.blue },
    { label: 'Interest', value: offer.interest, color: colors.blue200 },
    { label: 'Fees & charges', value: offer.fees, color: colors.amber },
  ];
  const rateType = { fixed: ' (fixed)', variable: ' (variable)', flat: ' (flat)' }[offer.rateType] || '';

  async function applyNow(token = unlock?.token) {
    setApply({ busy: true, done: false, error: '' });
    try {
      await api.saveOffer({
        offer: { bankName: offer.bankName, productName: offer.productName, rate: offer.rate, emi: offer.monthlyEmi, maxLoan: offer.principal, termYears: app.termYears, totalInterest: offer.interest, docCharge: offer.docCharge, totalCostOfCredit: offer.interest + offer.fees, ratesEffectiveDate: offer.ratesEffectiveDate, productId: offer.productId },
        sourceTrigger: 'apply_card', loanCategory: app.loanCategory, profile: leadProfile(app),
      }, token);
      await api.requestConsultant({ profile: leadProfile(app) }, token);
      setApply({ busy: false, done: true, error: '' });
    } catch (e) {
      if (e.status === 401) { setApply({ busy: false, done: false, error: '' }); setShowUnlock(true); return; }
      setApply({ busy: false, done: false, error: e.message });
    }
  }

  return (
    <Screen title="Cost breakdown" subtitle={`${offer.bankName} · ${offer.productName}`} onBack={() => navigation.goBack()}
      right={<RoundButton icon="icon-save" label={isSaved ? 'Remove from saved' : 'Save offer'} active={isSaved} onPress={() => toggleSaved(offer)} />}>
      <Card style={{ padding: 20, gap: 6, borderRadius: 20, marginTop: -8 }}>
        <T weight="medium" size={13} color={colors.muted}>Total you’ll repay</T>
        <T weight="bold" size={30}>{formatLKR(total)}</T>
        <T size={13} color={colors.muted}>{formatLKR(offer.monthlyEmi)} / month for {offer.months} months</T>
        <View style={st.bar}>
          {parts.map((p) => <View key={p.label} style={{ flex: Math.max(p.value, 1), height: 12, borderRadius: 3, backgroundColor: p.color }} />)}
        </View>
        {parts.map((p) => (
          <View key={p.label} style={st.legend}>
            <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: p.color }} />
            <T size={13} color={colors.muted} style={{ flex: 1 }}>{p.label}  ·  {pct(p.value, total)}%</T>
            <T weight="semibold" size={13}>{formatLKR(p.value)}</T>
          </View>
        ))}
        {offer.partial && <Note tone="amber">This lender lends up to {formatLKR(offer.maxLoan)}, less than the {formatLKR(requestedAmount(app))} you asked for. Figures are for the amount it can lend.</Note>}
      </Card>

      <View style={st.why}>
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
          <Icon name="icon-star-green-18" size={18} />
          <T weight="semibold" size={14} color={colors.greenInk}>{isBest ? 'Why this is your best match' : 'How this offer compares'}</T>
        </View>
        {bullets(offer, offers, app).map((b) => (
          <View key={b} style={{ flexDirection: 'row', gap: 8 }}>
            <Icon name="icon-check-green" size={16} />
            <T size={13} color={colors.greenInk} style={{ flex: 1, lineHeight: 18 }}>{b}</T>
          </View>
        ))}
      </View>

      <Card style={{ paddingHorizontal: 16, paddingVertical: 4 }}>
        <Fact label="Interest rate" value={`${formatRate(offer.rate)}${rateType}`} />
        <Fact label="Tenure" value={`${offer.months} months`} />
        <Fact label="Processing fee" value={`${formatLKR(offer.docCharge)}${offer.principal ? ` (${((offer.docCharge / offer.principal) * 100).toFixed(1)}%)` : ''}`} />
        {offer.legalFee > 0 && <Fact label="Legal & valuation fee" value={formatLKR(offer.legalFee)} />}
        <Fact label="Early settlement fee" value={offer.earlySettlementAllowed === false ? 'Not allowed' : offer.earlySettlementChargePct != null ? `${offer.earlySettlementChargePct}% of balance` : 'Not specified'} />
        <Fact label="Decision time" value={offer.processingDays ? `~${offer.processingDays} working days` : 'Not specified'} last={offer.netCashInHand == null} />
        {offer.netCashInHand != null && <Fact label="Cash in hand after settling" value={formatLKR(offer.netCashInHand)} last />}
      </Card>

      <Card style={{ padding: 16, gap: 12 }}>
        <Image source={require('../../assets/images/documents.jpg')} style={{ width: '100%', height: 130, borderRadius: 12 }} />
        <T weight="semibold" size={14}>Documents you’ll need</T>
        {documentsFor(app.loanCategory).map((d) => (
          <View key={d} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <View style={st.docIcon}><Icon name="icon-doc" size={16} /></View>
            <T weight="medium" size={13}>{d}</T>
          </View>
        ))}
      </Card>

      <View style={{ gap: 10, paddingTop: 4 }}>
        {apply.done
          ? <Note tone="green">Thanks! A WabyLoan consultant will call you about {offer.bankName}’s offer shortly.</Note>
          : <Button label={`Apply with ${offer.bankName}`} loading={apply.busy} onPress={() => (unlock || evaluation.anonymousMode ? applyNow() : setShowUnlock(true))} />}
        {!!apply.error && <Note tone="red">{apply.error}</Note>}
        <Button label="Compare with another offer" variant="secondary" onPress={() => navigation.goBack()} />
      </View>

      <UnlockSheet visible={showUnlock} title={`Apply with ${offer.bankName}`} intro="Verify your phone number and a WabyLoan consultant will help you apply. It’s free."
        onClose={() => setShowUnlock(false)} onUnlocked={(u) => applyNow(u.token)} />
    </Screen>
  );
}

function Fact({ label, value, last }) {
  return (
    <View style={[st.fact, last && { borderBottomWidth: 0 }]}>
      <T size={13} color={colors.muted}>{label}</T>
      <T weight="semibold" size={13} style={{ flexShrink: 1, textAlign: 'right' }}>{value}</T>
    </View>
  );
}

const st = StyleSheet.create({
  bar: { flexDirection: 'row', gap: 2, paddingTop: 10, paddingBottom: 6 },
  legend: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingTop: 6 },
  why: { backgroundColor: colors.green50, borderRadius: radius.lg, padding: 16, gap: 10 },
  fact: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: colors.line },
  docIcon: { width: 28, height: 28, borderRadius: 8, backgroundColor: colors.blue50, alignItems: 'center', justifyContent: 'center' },
});
