import { Tabs } from 'expo-router';
import { Ionicons, type IconName } from '../../components/ui';
import { SyncPill } from '../../components/SyncPill';
import { useApp } from '../../lib/app-state';
import { useLang } from '../../lib/i18n';
import { colors, fonts } from '../../theme';

const icon = (outline: IconName, filled: IconName) =>
  function TabIcon({ color, focused, size }: { color: unknown; focused: boolean; size: number }) {
    return <Ionicons name={focused ? filled : outline} size={size} color={color as string} />;
  };

export default function TabsLayout() {
  const { core, tick } = useApp();
  const { t } = useLang();
  void tick;
  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: colors.green },
        headerTintColor: colors.onGreen,
        headerTitleStyle: { fontWeight: '700', fontFamily: fonts.bold, fontSize: 18 },
        headerShadowVisible: false,
        headerRight: () => <SyncPill />,
        tabBarActiveTintColor: colors.green,
        tabBarInactiveTintColor: colors.faint,
        tabBarLabelStyle: { fontSize: 12, fontWeight: '600', fontFamily: fonts.semibold },
        tabBarStyle: { backgroundColor: colors.card, borderTopColor: colors.line, height: 70, paddingTop: 8, paddingBottom: 10 },
        sceneStyle: { backgroundColor: colors.bg },
      }}
    >
      <Tabs.Screen name="index" options={{ title: core.profile.shopName, tabBarLabel: t('tabs.bill'), tabBarIcon: icon('receipt-outline', 'receipt') }} />
      <Tabs.Screen name="items" options={{ title: t('tabs.items'), tabBarIcon: icon('cube-outline', 'cube') }} />
      <Tabs.Screen name="udhaar" options={{ title: t('tabs.udhaar'), tabBarIcon: icon('people-outline', 'people') }} />
      <Tabs.Screen name="sync" options={{ title: t('tabs.sync'), tabBarIcon: icon('sync-outline', 'sync') }} />
      <Tabs.Screen name="more" options={{ title: t('tabs.more'), tabBarLabel: t('tabs.more'), tabBarIcon: icon('menu-outline', 'menu') }} />
    </Tabs>
  );
}
