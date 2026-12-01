import { View } from 'react-native';
import { useApplication } from '../context/ApplicationContext';
import { OfferCard } from '../components/OfferCard';
import { Button, Icon, Screen, T } from '../components/ui';
import { colors } from '../theme/theme';

export default function SavedScreen({ navigation }) {
  const { saved } = useApplication();
  return (
    <Screen title="Saved offers" subtitle={saved.length ? `${saved.length} saved` : 'Offers you bookmark appear here'}>
      {saved.length === 0 ? (
        <View style={{ alignItems: 'center', gap: 12, paddingVertical: 48 }}>
          <Icon name="nav-saved" size={32} />
          <T weight="semibold" size={16}>No saved offers yet</T>
          <T size={14} color={colors.muted} style={{ textAlign: 'center', lineHeight: 20 }}>Tap the bookmark on any cost breakdown to keep it here.</T>
          <Button label="Start comparing" onPress={() => navigation.navigate('AboutYou')} style={{ alignSelf: 'stretch' }} />
        </View>
      ) : (
        saved.map((o) => <OfferCard key={o.key} offer={o} onPress={() => navigation.navigate('Breakdown', { key: o.key })} />)
      )}
    </Screen>
  );
}
