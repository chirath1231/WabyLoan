import { useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, TextInput, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { api } from '../api/client';
import { useApplication } from '../context/ApplicationContext';
import { Button, Card, Field, Icon, MoneyInput, Note, Screen, Segmented, T } from '../components/ui';
import { colors, font, radius } from '../theme/theme';
import { formatLKR, formatNumber, parseMoney } from '../lib/format';
import { incomeTotals, newIncomeItem } from '../lib/loan';

const usesSimpleIncome = (app) => app.sector === 'self_employed' || app.loanCategory === 'business' || app.loanCategory === 'pension';
const simpleLabel = (app) => (app.loanCategory === 'business' ? 'Average monthly business revenue' : app.loanCategory === 'pension' ? 'Monthly pension' : 'Average monthly income');

function Line({ item, editable, onChange, onRemove }) {
  const neg = item.type === 'deduction';
  const off = !item.checked;
  return (
    <View style={st.line}>
      <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: item.checked }} accessibilityLabel={`Count ${item.label || 'this line'} as monthly`}
        onPress={() => onChange({ checked: !item.checked })} hitSlop={8} style={[st.box, item.checked && st.boxOn]}>
        {item.checked && <Icon name="icon-checkmark-white" size={12} />}
      </Pressable>
      {editable && !item.fixed
        ? <TextInput style={[st.lineText, st.editLabel]} value={item.label} placeholder={neg ? 'Deduction name' : 'Allowance name'} placeholderTextColor={colors.muted} onChangeText={(v) => onChange({ label: v })} />
        : <T size={13} color={off ? colors.muted : colors.ink} style={{ flex: 1 }}>{item.label}</T>}
      {item.fixed && !editable && <Icon name="icon-lock" size={13} />}
      {editable ? (
        <View style={st.amountEdit}>
          <T weight="semibold" size={13} color={neg ? colors.danger : colors.ink}>{neg ? '−' : '+'}</T>
          <TextInput style={[st.lineText, { minWidth: 80, textAlign: 'right', fontFamily: font.semibold }]} keyboardType="number-pad" placeholder="0" placeholderTextColor={colors.muted}
            accessibilityLabel={`${item.label || 'Line'} amount`} value={item.amount ? formatNumber(item.amount) : ''} onChangeText={(v) => onChange({ amount: parseMoney(v) })} />
        </View>
      ) : (
        <T weight="semibold" size={13} color={off ? colors.muted : neg ? colors.danger : colors.ink}>{neg ? '− ' : '+ '}{formatNumber(item.amount)}</T>
      )}
      {editable && !item.fixed && <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${item.label || 'line'}`} onPress={onRemove} hitSlop={8}><T size={16} color={colors.muted}>✕</T></Pressable>}
    </View>
  );
}

export default function IncomeScreen({ navigation }) {
  const { app, update } = useApplication();
  const [reading, setReading] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [error, setError] = useState('');
  const totals = incomeTotals(app);
  const simple = usesSimpleIncome(app);
  const showLines = app.incomeMode === 'manual' || app.payslip;

  const setItem = (id, patch) => update((a) => ({ incomeItems: a.incomeItems.map((i) => (i.id === id ? { ...i, ...patch } : i)) }));

  async function pickPayslip(fromCamera) {
    const perm = fromCamera ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) return Alert.alert('Permission needed', `Allow ${fromCamera ? 'camera' : 'photo'} access to read your payslip, or enter your income manually.`);
    const res = fromCamera
      ? await ImagePicker.launchCameraAsync({ quality: 0.8 })
      : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8 });
    if (res.canceled || !res.assets?.[0]) return;
    setReading(true);
    setUploadError('');
    try {
      const r = await api.extractPayslip(res.assets[0]);
      update({
        incomeItems: r.items.length ? r.items.map((i) => newIncomeItem(i.label, i.amount, i.type, { fixed: i.fixed })) : [newIncomeItem('Basic salary', r.basicSalary, 'earning', { fixed: true })],
        payslip: { payPeriod: r.payPeriod, employeeName: r.employeeName, designation: r.designation },
        ...(r.employerName && !app.employerName ? { employerName: r.employerName } : {}),
        ...(r.otherIncome != null ? { otherIncomeMonthly: r.otherIncome } : {}),
      });
    } catch (e) {
      setUploadError(e.message);
    } finally {
      setReading(false);
    }
  }

  const next = () => {
    if (!(totals.gross > 0)) return setError(simple ? 'Enter your monthly income.' : 'Add your basic salary (or upload a payslip) to continue.');
    if (totals.net <= 0) return setError('Your deductions are more than your earnings. Untick anything that isn’t paid every month.');
    setError('');
    navigation.navigate('LoanDetails');
  };

  return (
    <Screen title="Your income" subtitle="Step 2 of 3" step={2} onBack={() => navigation.goBack()}>
      {simple ? (
        <Field label={simpleLabel(app)}>
          <MoneyInput value={totals.gross} accessibilityLabel={simpleLabel(app)} onChange={(v) => update({ incomeItems: [newIncomeItem(simpleLabel(app), v, 'earning', { fixed: true })], payslip: null })} />
        </Field>
      ) : (
        <>
          <Segmented value={app.incomeMode} onChange={(v) => update({ incomeMode: v })}
            options={[{ value: 'upload', label: 'Upload payslip', icon: 'icon-upload' }, { value: 'manual', label: 'Enter manually', icon: 'icon-file' }]} />

          {app.incomeMode === 'upload' && (
            <Card style={{ padding: 16, gap: 12, alignItems: 'center' }}>
              {reading ? (
                <><ActivityIndicator color={colors.blue} /><T size={14} color={colors.muted}>Reading your payslip…</T></>
              ) : (
                <>
                  <T weight="semibold" size={14}>{app.payslip ? 'Read a different payslip' : 'Snap or choose your latest payslip'}</T>
                  <View style={{ flexDirection: 'row', gap: 10, alignSelf: 'stretch' }}>
                    <Button label="Take photo" variant="secondary" style={{ flex: 1 }} onPress={() => pickPayslip(true)} />
                    <Button label="Choose photo" variant="secondary" style={{ flex: 1 }} onPress={() => pickPayslip(false)} />
                  </View>
                </>
              )}
              {!!uploadError && <Note tone="red">{uploadError} You can also enter your income manually.</Note>}
            </Card>
          )}

          {showLines && (
            <Card style={{ padding: 16, gap: 10 }}>
              {app.incomeMode === 'upload' && app.payslip && (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <View style={st.ok}><Icon name="icon-check-green" size={16} /></View>
                  <View style={{ flex: 1 }}>
                    <T weight="semibold" size={14}>Payslip read{app.payslip.payPeriod ? ` · ${app.payslip.payPeriod}` : ''}</T>
                    <T size={12} color={colors.muted}>{[app.payslip.employeeName, app.payslip.designation].filter(Boolean).join(' · ')}</T>
                  </View>
                </View>
              )}
              <T size={12} color={colors.muted}>{app.incomeMode === 'manual' ? 'Add your salary, allowances and deductions as they appear on your payslip.' : 'Untick anything that isn’t paid every month.'}</T>
              {app.incomeItems.map((item) => (
                <Line key={item.id} item={item} editable={app.incomeMode === 'manual'} onChange={(p) => setItem(item.id, p)}
                  onRemove={() => update((a) => ({ incomeItems: a.incomeItems.filter((i) => i.id !== item.id) }))} />
              ))}
              {app.incomeMode === 'manual' && (
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  {[['earning', '+ Allowance'], ['deduction', '+ Deduction']].map(([type, label]) => (
                    <Pressable key={type} accessibilityRole="button" style={st.add} onPress={() => update((a) => ({ incomeItems: [...a.incomeItems, newIncomeItem('', 0, type)] }))}>
                      <T weight="semibold" size={12.5} color={colors.blue}>{label}</T>
                    </Pressable>
                  ))}
                </View>
              )}
            </Card>
          )}

          {showLines && (
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Total label="Gross" value={formatLKR(totals.gross)} />
              <Total label="Deductions" value={formatLKR(totals.deductions)} color={colors.danger} />
              <Total label="Net / month" value={formatLKR(totals.net)} color={colors.blue} />
            </View>
          )}
        </>
      )}

      <Field label="Average monthly overtime" hint="Optional">
        <MoneyInput value={app.otMonthlyAverage} accessibilityLabel="Average monthly overtime" onChange={(v) => update({ otMonthlyAverage: v })} />
      </Field>
      <Field label="Other monthly income" hint="Optional">
        <MoneyInput value={app.otherIncomeMonthly} accessibilityLabel="Other monthly income" onChange={(v) => update({ otherIncomeMonthly: v })} />
      </Field>

      {!!error && <Note tone="red">{error}</Note>}
      <Note tone="green">Your payslip is only used to check eligibility. It’s never stored or shared without your consent.</Note>
      <Button label="Continue" onPress={next} />
    </Screen>
  );
}

function Total({ label, value, color = colors.ink }) {
  return (
    <View style={st.total}>
      <T weight="medium" size={11} color={colors.muted}>{label}</T>
      <T weight="bold" size={12.5} color={color} numberOfLines={1} adjustsFontSizeToFit>{value}</T>
    </View>
  );
}

const st = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center', gap: 10, borderTopWidth: 1, borderTopColor: colors.line, paddingVertical: 9 },
  box: { width: 18, height: 18, borderRadius: 5, borderWidth: 1.5, borderColor: colors.lineStrong, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  boxOn: { backgroundColor: colors.blue, borderColor: colors.blue },
  lineText: { fontFamily: font.regular, fontSize: 13, color: colors.ink, paddingVertical: 4 },
  editLabel: { flex: 1, borderBottomWidth: 1, borderBottomColor: colors.line },
  amountEdit: { flexDirection: 'row', alignItems: 'center', gap: 4, borderWidth: 1, borderColor: colors.line, borderRadius: 8, paddingHorizontal: 8 },
  ok: { width: 32, height: 32, borderRadius: 16, backgroundColor: colors.green50, alignItems: 'center', justifyContent: 'center' },
  add: { borderWidth: 1, borderStyle: 'dashed', borderColor: colors.lineStrong, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6 },
  total: { flex: 1, backgroundColor: '#fff', borderWidth: 1, borderColor: colors.line, borderRadius: radius.sm, paddingVertical: 12, paddingHorizontal: 8, alignItems: 'center', gap: 3 },
});
