import { useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../api/client';
import { useApplication } from '../context/ApplicationContext';
import { leadProfile } from '../lib/loan';
import { colors } from '../theme/theme';
import { Button, Field, Note, T, TextField } from './ui';

/** Bottom sheet: phone verification that unlocks every offer (POST /api/leads/unlock/otp/send + /verify). */
export function UnlockSheet({ visible, onClose, onUnlocked, title = 'See every offer', intro }) {
  const { app, setUnlock } = useApplication();
  const insets = useSafeAreaInsets();
  const [step, setStep] = useState('details');
  const [form, setForm] = useState({ fullName: '', phone: '', email: '', code: '' });
  const [hint, setHint] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));

  async function sendCode() {
    setError('');
    if (!form.fullName.trim()) return setError('Please enter your full name.');
    setBusy(true);
    try {
      const r = await api.sendOtp(form.phone);
      setHint(r.hint || 'We sent a 6-digit code to your phone.');
      setStep('code');
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  }

  async function verify() {
    setError('');
    setBusy(true);
    try {
      const r = await api.verifyOtp({ fullName: form.fullName, phone: form.phone, email: form.email || undefined, code: form.code, profile: leadProfile(app) });
      const u = { token: r.token, fullName: r.fullName };
      setUnlock(u);
      setStep('details');
      onClose();
      onUnlocked?.(u);
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  }

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={st.backdrop} onPress={onClose} accessibilityLabel="Close" />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={[st.sheet, { paddingBottom: 24 + insets.bottom }]}>
          <View style={st.grabber} />
          <T weight="bold" size={20}>{title}</T>
          <T size={14} color={colors.muted} style={{ lineHeight: 20 }}>{intro || 'Verify your phone number to see every bank’s offer. It’s free and doesn’t affect your credit score.'}</T>
          {step === 'details' ? (
            <>
              <Field label="Full name"><TextField value={form.fullName} onChangeText={set('fullName')} autoComplete="name" textContentType="name" /></Field>
              <Field label="Mobile number"><TextField value={form.phone} onChangeText={set('phone')} keyboardType="phone-pad" placeholder="07X XXX XXXX" autoComplete="tel" /></Field>
              <Field label="Email" hint="Optional"><TextField value={form.email} onChangeText={set('email')} keyboardType="email-address" autoCapitalize="none" autoComplete="email" /></Field>
              {!!error && <Note tone="red">{error}</Note>}
              <Button label="Send code" onPress={sendCode} loading={busy} />
            </>
          ) : (
            <>
              {!!hint && <Note tone="blue">{hint}</Note>}
              <Field label="Verification code"><TextField value={form.code} onChangeText={set('code')} keyboardType="number-pad" autoComplete="sms-otp" textContentType="oneTimeCode" /></Field>
              {!!error && <Note tone="red">{error}</Note>}
              <Button label="Verify & continue" onPress={verify} loading={busy} />
              <Button label="Change number" variant="secondary" onPress={() => { setStep('details'); setError(''); }} />
            </>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const st = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(14,23,38,0.45)' },
  sheet: { backgroundColor: '#fff', borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 24, gap: 16 },
  grabber: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: colors.line, marginTop: -8 },
});
