import { useEffect, useState } from 'react';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { ActivityIndicator, View } from 'react-native';
import { PlusJakartaSans_500Medium, PlusJakartaSans_600SemiBold, PlusJakartaSans_700Bold, PlusJakartaSans_800ExtraBold, useFonts } from '@expo-google-fonts/plus-jakarta-sans';
import * as SplashScreen from 'expo-splash-screen';
import { Frame } from '../components/Frame';
import { AppProvider, useApp } from '../lib/app-state';
import { LangProvider, useLang } from '../lib/i18n';
import { STRINGS } from '../lib/strings';
import { colors, fonts } from '../theme';

SplashScreen.preventAutoHideAsync();

const header = {
  headerStyle: { backgroundColor: colors.green },
  headerTintColor: colors.onGreen,
  headerTitleStyle: { fontWeight: '700' as const, fontSize: 18, fontFamily: fonts.bold },
  headerShadowVisible: false,
  contentStyle: { backgroundColor: colors.bg },
};

function Routes() {
  const { signedIn } = useApp();
  const { t } = useLang();
  return (
    <Stack screenOptions={header}>
      <Stack.Protected guard={signedIn}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="product/[id]" options={{ title: t('stack.product') }} />
        <Stack.Screen name="cart" options={{ title: t('stack.cart') }} />
        <Stack.Screen name="order/[id]" options={{ title: t('stack.order') }} />
      </Stack.Protected>
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="login" options={{ headerShown: false }} />
        <Stack.Screen name="register" options={{ title: t('stack.register') }} />
      </Stack.Protected>
    </Stack>
  );
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({ PlusJakartaSans_500Medium, PlusJakartaSans_600SemiBold, PlusJakartaSans_700Bold, PlusJakartaSans_800ExtraBold });
  const [timedOut, setTimedOut] = useState(false);
  useEffect(() => {
    if (fontsLoaded || fontError) return;
    const timer = setTimeout(() => setTimedOut(true), 4000);
    return () => clearTimeout(timer);
  }, [fontsLoaded, fontError]);
  const ready = fontsLoaded || fontError || timedOut;

  useEffect(() => {
    if (ready) void SplashScreen.hideAsync();
  }, [ready]);

  if (!ready) return null;

  return (
    <Frame>
      <AppProvider
        fallback={
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.green }}>
            <ActivityIndicator size="large" color={colors.primary} />
          </View>
        }
      >
        <LangProvider dict={STRINGS}>
          <StatusBar style="light" />
          <Routes />
        </LangProvider>
      </AppProvider>
    </Frame>
  );
}
