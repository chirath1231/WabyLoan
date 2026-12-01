import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { NavigationContainer, DefaultTheme } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFonts, Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold } from '@expo-google-fonts/inter';
import { ApplicationProvider, useApplication } from './src/context/ApplicationContext';
import { Icon, T } from './src/components/ui';
import { colors } from './src/theme/theme';
import HomeScreen from './src/screens/HomeScreen';
import AboutYouScreen from './src/screens/AboutYouScreen';
import IncomeScreen from './src/screens/IncomeScreen';
import LoanDetailsScreen from './src/screens/LoanDetailsScreen';
import ResultsScreen from './src/screens/ResultsScreen';
import BreakdownScreen from './src/screens/BreakdownScreen';
import SavedScreen from './src/screens/SavedScreen';
import ProfileScreen from './src/screens/ProfileScreen';

const Stack = createNativeStackNavigator();
const Tabs = createBottomTabNavigator();

const TAB_ICONS = { Home: 'nav-home', Compare: 'nav-compare', Saved: 'nav-saved', Profile: 'nav-profile' };

/** The Figma "Bottom nav": icon + label, blue when active. */
function BottomNav({ state, navigation }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[st.nav, { paddingBottom: Math.max(insets.bottom, 12) + 4 }]} accessibilityRole="tablist">
      {state.routes.map((route, i) => {
        const focused = state.index === i;
        const color = focused ? colors.blue : colors.muted;
        return (
          <Pressable key={route.key} accessibilityRole="tab" accessibilityState={{ selected: focused }} accessibilityLabel={route.name} style={st.navItem}
            onPress={() => {
              const e = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
              if (!focused && !e.defaultPrevented) navigation.navigate(route.name, route.params);
            }}>
            <Icon name={TAB_ICONS[route.name]} size={22} color={color} />
            <T weight={focused ? 'semibold' : 'medium'} size={11} color={color}>{route.name}</T>
          </Pressable>
        );
      })}
    </View>
  );
}

function MainTabs() {
  return (
    <Tabs.Navigator screenOptions={{ headerShown: false }} tabBar={(p) => <BottomNav {...p} />}>
      <Tabs.Screen name="Home" component={HomeScreen} />
      <Tabs.Screen name="Compare" component={ResultsScreen} initialParams={{ fromTab: true }} />
      <Tabs.Screen name="Saved" component={SavedScreen} />
      <Tabs.Screen name="Profile" component={ProfileScreen} />
    </Tabs.Navigator>
  );
}

function Root() {
  const { ready } = useApplication();
  if (!ready) return <Splash />;
  return (
    <Stack.Navigator screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }}>
      <Stack.Screen name="Main" component={MainTabs} />
      <Stack.Screen name="AboutYou" component={AboutYouScreen} />
      <Stack.Screen name="Income" component={IncomeScreen} />
      <Stack.Screen name="LoanDetails" component={LoanDetailsScreen} />
      <Stack.Screen name="Results" component={ResultsScreen} />
      <Stack.Screen name="Breakdown" component={BreakdownScreen} />
    </Stack.Navigator>
  );
}

function Splash() {
  return <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg }}><ActivityIndicator color={colors.blue} /></View>;
}

const navTheme = { ...DefaultTheme, colors: { ...DefaultTheme.colors, background: colors.bg, primary: colors.blue } };

export default function App() {
  const [fontsLoaded] = useFonts({ Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold });
  if (!fontsLoaded) return <Splash />;
  return (
    <SafeAreaProvider>
      <ApplicationProvider>
        <NavigationContainer theme={navTheme}>
          <StatusBar style="dark" />
          <Root />
        </NavigationContainer>
      </ApplicationProvider>
    </SafeAreaProvider>
  );
}

const st = StyleSheet.create({
  nav: { flexDirection: 'row', justifyContent: 'space-between', backgroundColor: '#fff', borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 12, paddingHorizontal: 32 },
  navItem: { alignItems: 'center', gap: 4, minWidth: 56 },
});
