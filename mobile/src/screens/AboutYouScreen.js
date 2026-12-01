import { useState } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useApplication } from '../context/ApplicationContext';
import { Button, Chip, Field, Icon, MoneyInput, Note, NumberInput, OptionCard, Screen, T, TextField, ToggleCard, s as ui } from '../components/ui';
import { colors } from '../theme/theme';
import { GENDERS, loanTypeShort, yearsToRetirement } from '../lib/loan';

function validate(app, master) {
  const e = {};
  const cat = master.loanCategories.find((c) => c.Code === app.loanCategory);
  if (!cat || !cat.IsEnabled) e.loanCategory = 'Choose a loan type that’s open for applications.';
  if (!app.sector) e.sector = 'Choose your employment sector.';
  if (!app.occupation) e.occupation = 'Choose your occupation.';
  if (!(app.age >= 18 && app.age <= 75)) e.age = 'Enter an age between 18 and 75.';
  else if (!(app.retirementAge > app.age)) e.age = 'Retirement age must be above your age.';
  if (app.loanCategory === 'housing' && app.jointApplicant && !(app.coApplicantIncome > 0)) e.co = 'Enter the co-applicant’s monthly income.';
  return e;
}

function OccupationPicker({ visible, options, value, onPick, onClose }) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={st.backdrop} onPress={onClose} accessibilityLabel="Close" />
      <View style={[st.sheet, { paddingBottom: insets.bottom + 12 }]}>
        <T weight="bold" size={18} style={{ paddingHorizontal: 24, paddingBottom: 8 }}>Occupation</T>
        <FlatList data={options} keyExtractor={(o) => o.Code} renderItem={({ item }) => (
          <Pressable accessibilityRole="button" accessibilityState={{ selected: item.Code === value }} onPress={() => { onPick(item.Code); onClose(); }}
            style={({ pressed }) => [st.pickRow, pressed && { backgroundColor: colors.bg }]}>
            <T weight={item.Code === value ? 'semibold' : 'regular'} size={15} color={item.Code === value ? colors.blue : colors.ink}>{item.Label}</T>
            {item.Code === value && <Icon name="icon-check-green" size={16} />}
          </Pressable>
        )} />
      </View>
    </Modal>
  );
}

export default function AboutYouScreen({ navigation }) {
  const { app, update, master } = useApplication();
  const [errors, setErrors] = useState({});
  const [picker, setPicker] = useState(false);
  const occupation = master.occupations.find((o) => o.Code === app.occupation);
  const years = yearsToRetirement(app);
  const sectorRows = [master.sectors.slice(0, 2), master.sectors.slice(2, 4), master.sectors.slice(4)].filter((r) => r.length);

  const next = () => {
    const e = validate(app, master);
    setErrors(e);
    if (!Object.keys(e).length) navigation.navigate('Income');
  };

  return (
    <Screen title="About you" subtitle="Step 1 of 3" step={1} onBack={() => navigation.goBack()}>
      {!!master.error && <Note tone="red">Couldn’t load loan types and occupations: {master.error}</Note>}

      <Field label="What is the loan for?" error={errors.loanCategory}>
        <View style={ui.chips}>
          {master.loanCategories.filter((c) => c.IsEnabled).map((c) => (
            <Chip key={c.Code} label={loanTypeShort(c.Code, c.Label)} selected={app.loanCategory === c.Code}
              onPress={() => update({ loanCategory: c.Code, termYears: c.Code === 'housing' ? 20 : 5 })} />
          ))}
        </View>
      </Field>

      <Field label="Employment sector" error={errors.sector}>
        {sectorRows.map((row, i) => (
          <View key={i} style={ui.row}>
            {row.map((sct) => <OptionCard key={sct.Code} label={sct.Label} selected={app.sector === sct.Code} onPress={() => update({ sector: sct.Code })} />)}
            {row.length === 1 && <View style={{ flex: 1 }} />}
          </View>
        ))}
      </Field>

      <Field label="Occupation" error={errors.occupation}>
        <Pressable accessibilityRole="button" accessibilityLabel={`Occupation: ${occupation?.Label || 'not selected'}`} onPress={() => setPicker(true)} style={[ui.input, { paddingVertical: 14 }]}>
          <T weight="semibold" size={15} color={occupation ? colors.ink : colors.muted} style={{ flex: 1 }}>{occupation?.Label || 'Select your occupation'}</T>
          <Icon name="icon-chevron-select" size={18} />
        </Pressable>
        {occupation?.IsSpecialScheme && occupation.Code !== 'general' && (
          <View style={st.badge}><Icon name="icon-star-green-12" size={12} /><T weight="semibold" size={11.5} color={colors.green}>You may qualify for professional rates</T></View>
        )}
      </Field>

      <Field label="Gender" hint="Optional">
        <View style={ui.chips}>
          {GENDERS.map((g) => <Chip key={g.label} label={g.label} selected={app.gender === g.value} onPress={() => update({ gender: g.value })} />)}
        </View>
      </Field>

      <Field label="Age & retirement" error={errors.age}>
        <View style={ui.row}>
          <View style={{ flex: 1 }}><Field label="Your age" small><NumberInput value={app.age} suffix="yrs" accessibilityLabel="Your age" onChange={(v) => update({ age: v })} /></Field></View>
          <View style={{ flex: 1 }}><Field label="Retire at" small><NumberInput value={app.retirementAge} suffix="yrs" accessibilityLabel="Retirement age" onChange={(v) => update({ retirementAge: v })} /></Field></View>
        </View>
        {years > 0 && <Note tone="blue">Based on your age, banks can lend to you for up to {years} years.</Note>}
      </Field>

      <Field label="Employer name" hint="Optional">
        <TextField value={app.employerName} onChangeText={(v) => update({ employerName: v })} placeholder="e.g. Zenith Logistics (Pvt) Ltd" accessibilityLabel="Employer name" />
      </Field>

      <Field label="Time in current job" hint="Optional">
        <NumberInput value={app.employmentMonths} suffix="months" placeholder="0" accessibilityLabel="Months in current job" onChange={(v) => update({ employmentMonths: v })} />
      </Field>

      {app.loanCategory === 'housing' && (
        <ToggleCard title="Add a joint applicant" description="Combine a co-applicant's income to borrow more on a home loan." value={app.jointApplicant} onChange={(v) => update({ jointApplicant: v })}>
          <Field label="Co-applicant's monthly income" small error={errors.co}>
            <MoneyInput value={app.coApplicantIncome} onChange={(v) => update({ coApplicantIncome: v })} accessibilityLabel="Co-applicant's monthly income" />
          </Field>
        </ToggleCard>
      )}

      <Button label="Continue" onPress={next} />
      <OccupationPicker visible={picker} options={master.occupations} value={app.occupation} onPick={(v) => update({ occupation: v })} onClose={() => setPicker(false)} />
    </Screen>
  );
}

const st = StyleSheet.create({
  badge: { flexDirection: 'row', alignItems: 'center', gap: 5, alignSelf: 'flex-start', backgroundColor: colors.green50, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
  backdrop: { flex: 1, backgroundColor: 'rgba(14,23,38,0.45)' },
  sheet: { backgroundColor: '#fff', borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingTop: 20, maxHeight: '70%' },
  pickRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 24, paddingVertical: 16, borderTopWidth: 1, borderTopColor: colors.line },
});
