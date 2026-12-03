import { Tabs } from 'expo-router';
import { CartButton } from '../../../components/customer/CartButton';
import { Ionicons, type IconName } from '../../../components/ui';
import { useLang } from '../../../lib/customer/i18n';
import { colors, fonts } from '../../../theme';

const icon = (outline: IconName, filled: IconName) =>
  function TabIcon({ color, focused, size }: { color: unknown; focused: boolean; size: number }) {
    return <Ionicons name={focused ? filled : outline} size={size} color={color as string} />;
  };

export default function TabsLayout() {
  const { t } = useLang();
  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: colors.green },
        headerTintColor: colors.onGreen,
        headerTitleStyle: { fontWeight: '700', fontFamily: fonts.bold, fontSize: 18 },
        headerShadowVisible: false,
        tabBarActiveTintColor: colors.green,
        tabBarInactiveTintColor: colors.faint,
        tabBarLabelStyle: { fontSize: 12, fontWeight: '600', fontFamily: fonts.semibold },
        tabBarStyle: { backgroundColor: colors.card, borderTopColor: colors.line, height: 70, paddingTop: 8, paddingBottom: 10 },
        sceneStyle: { backgroundColor: colors.bg },
      }}
    >
      <Tabs.Screen name="index" options={{ title: t('login.appName'), tabBarLabel: t('tabs.shop'), tabBarIcon: icon('storefront-outline', 'storefront'), headerRight: () => <CartButton /> }} />
      <Tabs.Screen name="orders" options={{ title: t('tabs.orders'), tabBarIcon: icon('receipt-outline', 'receipt') }} />
      <Tabs.Screen name="account" options={{ title: t('tabs.account'), tabBarIcon: icon('person-outline', 'person') }} />
    </Tabs>
  );
}
