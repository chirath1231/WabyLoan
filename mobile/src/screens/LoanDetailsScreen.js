import { useState } from 'react';
import { View } from 'react-native';
import Slider from '@react-native-community/slider';
import { useApplication } from '../context/ApplicationContext';
import { Button, Card, Chip, Field, MoneyInput, Note, NumberInput, Screen, Segmented, T, ToggleCard, s as ui } from '../components/ui';
import { colors } from '../theme/theme';
import { formatLKR } from '../lib/format';
import { LEGAL_FEE_CAP, LEGAL_FEE_PCT, legalFeeEstimate, requestedAmount, termOptions, yearsToRetirement } from '../lib/loan';

function validate(app) {
  const e = {};
  if (app.loanCategory === 'housing' && !(app.propertyValue > 0)) e.asset = 'Enter the property value.';
  if (app.loanCategory === 'vehicle') {
    if (!(app.vehicleValuation > 0)) e.asset = 'Enter the vehicle’s value.';
    const age = new Date().getFullYear() - Number(app.vehicleYear);
    if (!(app.vehicleYear >= 1980) || age < 0) e.year = 'Enter the year of manufacture.';
    else if (age > 15) e.year = 'Lenders don’t lease vehicles older than 15 years.';
  }
  if (!['housing', 'vehicle'].includes(app.loanCategory) && !(app.loanAmount > 0)) e.asset = 'Enter how much you need.';
  if (app.hasObligations && app.settleExistingLoans && !(app.existingLoanBalance > 0)) e.balance = 'Enter the balance to settle.';
  return e;
}

function DownPayment({ value, pct, min, max, onChange }) {
  return (
    <Field label="Down payment" hint={`${pct}% · ${formatLKR((Number(value) || 0) * pct / 100)}`}>
      <Card style={{ padding: 16, gap: 8 }}>
        <Slider minimumValue={min} maximumValue={max} step={5} value={pct} onValueChange={onChange} accessibilityLabel="Down payment percentage"
          minimumTrackTintColor={colors.blue} maximumTrackTintColor={colors.line} thumbTintColor={colors.blue} />
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <T size={12} color={colors.muted}>{min}%</T><T size={12} color={colors.muted}>{max}%</T>
        </View>
      </Card>
    </Field>
  );
}

export default function LoanDetailsScreen({ navigation }) {
  const { app, update, evaluate } = useApplication();
  const [errors, setErrors] = useState({});
  const housing = app.loanCategory === 'housing';
  const vehicle = app.loanCategory === 'vehicle';
  const maxYears = yearsToRetirement(app);

  const next = () => {
    const e = validate(app);
    setErrors(e);
    if (Object.keys(e).length) return;
    evaluate(true);
    navigation.navigate('Results');
  };

  return (
    <Screen title={housing ? 'Home loan details' : vehicle ? 'Vehicle leasing details' : 'Loan details'} subtitle="Step 3 of 3" step={3} onBack={() => navigation.goBack()}>
      {housing && (
        <>
          <Field label="Property value" error={errors.asset}><MoneyInput value={app.propertyValue} accessibilityLabel="Property value" onChange={(v) => update({ propertyValue: v })} /></Field>
          <DownPayment value={app.propertyValue} pct={app.housingDownPaymentPct} min={10} max={50} onChange={(v) => update({ housingDownPaymentPct: v })} />
        </>
      )}
      {vehicle && (
        <>
          <Field label="Vehicle value" error={errors.asset}><MoneyInput value={app.vehicleValuation} accessibilityLabel="Vehicle value" onChange={(v) => update({ vehicleValuation: v })} /></Field>
          <Field label="Year of manufacture" error={errors.year}><NumberInput value={app.vehicleYear} accessibilityLabel="Year of manufacture" onChange={(v) => update({ vehicleYear: v })} /></Field>
          <DownPayment value={app.vehicleValuation} pct={app.vehicleDownPaymentPct} min={10} max={60} onChange={(v) => update({ vehicleDownPaymentPct: v })} />
        </>
      )}
      {!housing && !vehicle && (
        <Field label="How much do you need?" error={errors.asset}><MoneyInput value={app.loanAmount} accessibilityLabel="Loan amount" onChange={(v) => update({ loanAmount: v })} /></Field>
      )}
      {(housing || vehicle) && requestedAmount(app) > 0 && <T size={13} color={colors.muted}>You’d borrow <T weight="semibold" size={13}>{formatLKR(requestedAmount(app))}</T>.</T>}

      <Field label="Repayment period" hint={`${app.termYears * 12} months`}>
        <View style={ui.chips}>
          {termOptions(app.loanCategory).map((y) => (
            <Chip key={y} label={`${y} ${y === 1 ? 'yr' : 'yrs'}`} selected={app.termYears === y} disabled={y > maxYears} onPress={() => update({ termYears: y })} />
          ))}
        </View>
      </Field>
      {app.termYears > maxYears && <Note tone="amber">This period runs past your retirement age, so most banks won’t offer it. Choose {maxYears} years or less.</Note>}

      {housing && app.propertyValue > 0 && (
        <Note tone="blue">Estimated legal & valuation fee: {formatLKR(legalFeeEstimate(app.propertyValue))} ({LEGAL_FEE_PCT}% of property value, max {formatLKR(LEGAL_FEE_CAP)}).</Note>
      )}

      <Field label="Do you pay any loans or credit cards now?">
        <Segmented value={app.hasObligations} onChange={(v) => update({ hasObligations: v })} options={[{ value: true, label: 'Yes' }, { value: false, label: 'No' }]} />
      </Field>
      {app.hasObligations && (
        <>
          <Field label="Total monthly loan & card payments"><MoneyInput value={app.existingObligations} accessibilityLabel="Total monthly loan and card payments" onChange={(v) => update({ existingObligations: v })} /></Field>
          <ToggleCard title="Settle these with the new loan" description="We’ll show what you have left after paying them off." value={app.settleExistingLoans} onChange={(v) => update({ settleExistingLoans: v })}>
            <Field label="Outstanding balance to settle" small error={errors.balance}>
              <MoneyInput value={app.existingLoanBalance} accessibilityLabel="Outstanding balance to settle" onChange={(v) => update({ existingLoanBalance: v })} />
            </Field>
          </ToggleCard>
        </>
      )}

      <Button label="See eligible banks" onPress={next} />
    </Screen>
  );
}
