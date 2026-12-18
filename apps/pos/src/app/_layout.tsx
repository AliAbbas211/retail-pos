import '../lib/crash-reporter';
import { useEffect, useState } from 'react';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { ActivityIndicator, View } from 'react-native';
import { PlusJakartaSans_500Medium, PlusJakartaSans_600SemiBold, PlusJakartaSans_700Bold, PlusJakartaSans_800ExtraBold, useFonts } from '@expo-google-fonts/plus-jakarta-sans';
import * as SplashScreen from 'expo-splash-screen';
import { Frame } from '../components/Frame';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { LangProvider, useLang } from '../lib/i18n';
import { STRINGS } from '../lib/strings';
import { CustomerAppProvider, useCustomerApp } from '../lib/customer/app-state';
import { useOrderPushNavigation } from '../lib/customer/push-registration';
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
  const customerApp = useCustomerApp();
  const { t } = useLang();
  useOrderPushNavigation();
  return (
    <Stack screenOptions={header}>
      <Stack.Protected guard={customerApp.signedIn}>
        <Stack.Screen name="(customer)/(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="(customer)/product/[id]" options={{ title: t('stack.customerProduct') }} />
        <Stack.Screen name="(customer)/cart" options={{ title: t('stack.customerCart') }} />
        <Stack.Screen name="(customer)/order/[id]" options={{ title: t('stack.customerOrder') }} />
      </Stack.Protected>
      <Stack.Protected guard={!customerApp.signedIn}>
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="customer-register" options={{ title: t('stack.customerRegister') }} />
      </Stack.Protected>
    </Stack>
  );
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({ PlusJakartaSans_500Medium, PlusJakartaSans_600SemiBold, PlusJakartaSans_700Bold, PlusJakartaSans_800ExtraBold });
  // Some hosting contexts (e.g. a sandboxed preview) can stall font loading
  // indefinitely without ever resolving or rejecting. Rather than leave the
  // screen blank forever, render with the system font once this grace period
  // passes — a plain-looking app beats one that never appears.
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

  if (!ready) {
    // A plain `return null` here is visually identical to a silent crash (both are a blank white
    // screen, since no splash image/color is configured) -- there was no way to tell "still
    // loading fonts" apart from "something crashed before it could render anything". Showing a
    // spinner on the app's own green makes those two cases look different on screen.
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.green }}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  return (
    <ErrorBoundary>
    <Frame>
      <CustomerAppProvider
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
      </CustomerAppProvider>
    </Frame>
    </ErrorBoundary>
  );
}
