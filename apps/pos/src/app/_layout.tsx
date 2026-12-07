import '../lib/crash-reporter';
import { useEffect, useState } from 'react';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { ActivityIndicator, View } from 'react-native';
import { PlusJakartaSans_500Medium, PlusJakartaSans_600SemiBold, PlusJakartaSans_700Bold, PlusJakartaSans_800ExtraBold, useFonts } from '@expo-google-fonts/plus-jakarta-sans';
import * as SplashScreen from 'expo-splash-screen';
import { Frame } from '../components/Frame';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { AppProvider, useApp } from '../lib/app-state';
import { LangProvider, useLang } from '../lib/i18n';
import { STRINGS } from '../lib/strings';
import { CustomerAppProvider, useCustomerApp } from '../lib/customer/app-state';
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
  const customerApp = useCustomerApp();
  const { t } = useLang();
  const anonymous = !signedIn && !customerApp.signedIn;
  return (
    <Stack screenOptions={header}>
      <Stack.Protected guard={signedIn}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="checkout" options={{ title: t('stack.checkout') }} />
        <Stack.Screen name="receipt" options={{ title: t('stack.receipt'), headerBackVisible: false }} />
        <Stack.Screen name="pick-item" options={{ title: t('stack.pickItem') }} />
        <Stack.Screen name="stock-in" options={{ title: t('stack.stockIn') }} />
        <Stack.Screen name="new-item" options={{ title: t('stack.newItem') }} />
        <Stack.Screen name="returns" options={{ title: t('stack.returns') }} />
        <Stack.Screen name="reports" options={{ title: t('stack.reports') }} />
        <Stack.Screen name="cashbook" options={{ title: t('stack.cashbook') }} />
        <Stack.Screen name="suppliers" options={{ title: t('stack.suppliers') }} />
        <Stack.Screen name="supplier" options={{ title: t('stack.supplier') }} />
        <Stack.Screen name="new-supplier" options={{ title: t('stack.newSupplier') }} />
        <Stack.Screen name="new-purchase" options={{ title: t('stack.newPurchase') }} />
        <Stack.Screen name="purchase" options={{ title: t('stack.purchase') }} />
        <Stack.Screen name="purchase-return" options={{ title: t('stack.purchaseReturn') }} />
        <Stack.Screen name="return-bill" options={{ title: t('stack.returnBill') }} />
        <Stack.Screen name="new-customer" options={{ title: t('stack.newCustomer') }} />
        <Stack.Screen name="customer" options={{ title: t('stack.customer') }} />
        <Stack.Screen name="edit-item" options={{ title: t('stack.editItem') }} />
        <Stack.Screen name="scan" options={{ title: t('stack.scan'), presentation: 'modal' }} />
      </Stack.Protected>
      <Stack.Protected guard={!signedIn && customerApp.signedIn}>
        <Stack.Screen name="(customer)/(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="(customer)/product/[id]" options={{ title: t('stack.customerProduct') }} />
        <Stack.Screen name="(customer)/cart" options={{ title: t('stack.customerCart') }} />
        <Stack.Screen name="(customer)/order/[id]" options={{ title: t('stack.customerOrder') }} />
      </Stack.Protected>
      <Stack.Protected guard={anonymous}>
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="login" options={{ headerShown: false }} />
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
      <AppProvider
        fallback={
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.green }}>
            <ActivityIndicator size="large" color={colors.primary} />
          </View>
        }
      >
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
      </AppProvider>
    </Frame>
    </ErrorBoundary>
  );
}
