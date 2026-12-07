import { Alert } from 'react-native';

/**
 * Catches JS errors that happen outside React's render tree (e.g. during a module's own
 * top-level code, before anything has mounted) -- the kind `ErrorBoundary` cannot see, because
 * it is itself a React component and never gets a chance to render if the crash happens before
 * React starts. A release build has no red-screen overlay for these, so without this they just
 * leave a permanently blank screen with nothing to go on.
 *
 * This file must be the FIRST import in the app's entry module (src/app/_layout.tsx), above every
 * other import, so this handler is registered before any of those other modules' own top-level
 * code runs and has a chance to throw.
 */
const g = global as unknown as {
  ErrorUtils?: {
    getGlobalHandler?: () => ((error: Error, isFatal?: boolean) => void) | undefined;
    setGlobalHandler: (handler: (error: Error, isFatal?: boolean) => void) => void;
  };
};

// Everything here is wrapped defensively: this file's whole job is to make crashes visible, so it
// must never itself become a new way for the app to crash before anything else even runs.
try {
  if (g.ErrorUtils) {
    const original = g.ErrorUtils.getGlobalHandler?.();
    g.ErrorUtils.setGlobalHandler((error: Error, isFatal) => {
      try {
        const message = `${isFatal ? '[FATAL]' : '[ERROR]'} ${error?.name}: ${error?.message}\n\n${error?.stack ?? '(no stack)'}`;
        // eslint-disable-next-line no-console
        console.error('Uncaught global error', error);
        Alert.alert('Crash caught', message.slice(0, 3000));
      } catch {
        // The alert itself must never throw; if it does there is nothing more we can do here.
      }
      try {
        original?.(error, isFatal);
      } catch {
        // Ignore: calling through to the original handler is best-effort.
      }
    });
  }
} catch {
  // Setting up the handler itself must never be the thing that crashes the app.
}
