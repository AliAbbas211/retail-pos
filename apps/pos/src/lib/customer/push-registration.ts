import { useEffect } from 'react';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { Platform } from 'react-native';
import type { Api } from './api';

/**
 * Best-effort: registers this device for order-status push notifications. Never throws -- a
 * customer who denies the permission, or opens the app in Expo Go (push is unavailable there on
 * Android from SDK 53 onward; a development/production build is required), should see nothing
 * break, just no notifications.
 */
export async function registerForPushNotifications(api: Api): Promise<void> {
  try {
    // Loaded lazily so Expo Go / environments without a dev build of this module don't crash on import.
    const Notifications = await import('expo-notifications');

    if (Platform.OS === 'android') {
      // Android 13+ won't even show the permission prompt until a channel exists.
      await Notifications.setNotificationChannelAsync('default', {
        name: 'Orders',
        importance: Notifications.AndroidImportance.MAX,
      });
    }

    const current = await Notifications.getPermissionsAsync();
    if (!current.granted) {
      const requested = await Notifications.requestPermissionsAsync();
      if (!requested.granted) return;
    }

    const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    if (!projectId) return; // not linked to an EAS project yet -- nothing to register with

    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
    if (!token) return;

    const platform = Platform.OS === 'ios' ? 'ios' : Platform.OS === 'android' ? 'android' : 'web';
    await api.registerPushToken(token, platform);
  } catch {
    // Permission denial, Expo Go, offline, no EAS project yet -- none of these should ever surface
    // to the customer as an error; the app works fine without push.
  }
}

/** Tapping an order-status push (foreground, background, or cold-start) opens that order. Mount
 * once near the app root -- never throws, so it's safe in Expo Go / before a dev build exists. */
export function useOrderPushNavigation(): void {
  useEffect(() => {
    let subscription: { remove(): void } | undefined;
    let cancelled = false;

    (async () => {
      try {
        const Notifications = await import('expo-notifications');
        if (cancelled) return;

        const openOrder = (data: unknown) => {
          const orderId = (data as { orderId?: unknown } | undefined)?.orderId;
          if (typeof orderId === 'string' && orderId) router.push(`/(customer)/order/${orderId}`);
        };

        // The tap that cold-started the app (if any) -- fires once the router is ready.
        const cold = await Notifications.getLastNotificationResponseAsync();
        if (cold && !cancelled) openOrder(cold.notification.request.content.data);

        subscription = Notifications.addNotificationResponseReceivedListener((res) => {
          openOrder(res.notification.request.content.data);
        });
      } catch {
        // Expo Go without a dev build, or the module failing to load -- tapping just won't
        // navigate; nothing else in the app is affected.
      }
    })();

    return () => {
      cancelled = true;
      subscription?.remove();
    };
  }, []);
}
