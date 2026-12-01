import { Alert, View } from 'react-native';
import { API_BASE } from '../api/client';
import { useApplication } from '../context/ApplicationContext';
import { Button, Card, Screen, T } from '../components/ui';
import { colors } from '../theme/theme';
import { requirementSummary } from './ResultsScreen';

export default function ProfileScreen({ navigation }) {
  const { app, master, unlock, setUnlock, reset } = useApplication();
  return (
    <Screen title="Profile" subtitle={unlock?.fullName || 'Not verified yet'}>
      <Card style={{ padding: 16, gap: 6 }}>
        <T weight="semibold" size={14}>Your current comparison</T>
        <T size={13} color={colors.muted}>{requirementSummary(app, master)}</T>
        <View style={{ flexDirection: 'row', gap: 10, marginTop: 8 }}>
          <Button label="Edit answers" variant="secondary" style={{ flex: 1 }} onPress={() => navigation.navigate('AboutYou')} />
          <Button label="Start over" variant="secondary" style={{ flex: 1 }} onPress={() => Alert.alert('Start over?', 'This clears your answers on this phone.', [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Start over', style: 'destructive', onPress: reset },
          ])} />
        </View>
      </Card>
      <Card style={{ padding: 16, gap: 6 }}>
        <T weight="semibold" size={14}>Phone verification</T>
        <T size={13} color={colors.muted}>{unlock ? `Verified as ${unlock.fullName}. You can see every offer.` : 'Verify your phone from the results screen to see every offer.'}</T>
        {unlock && <Button label="Sign out" variant="secondary" style={{ marginTop: 8 }} onPress={() => setUnlock(null)} />}
      </Card>
      <T size={11} color={colors.muted}>Server: {API_BASE}</T>
    </Screen>
  );
}
