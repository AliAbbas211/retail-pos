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

function showCrash(label: string, error: unknown): void {
  try {
    const e = error instanceof Error ? error : new Error(String(error));
    const message = `${label} ${e.name}: ${e.message}\n\n${e.stack ?? '(no stack)'}`;
    // eslint-disable-next-line no-console
    console.error(label, error);
    Alert.alert('Crash caught', message.slice(0, 3000));
  } catch {
    // The alert itself must never throw; if it does there is nothing more we can do here.
  }
}

// Everything here is wrapped defensively: this file's whole job is to make crashes visible, so it
// must never itself become a new way for the app to crash before anything else even runs.
try {
  if (g.ErrorUtils) {
    const original = g.ErrorUtils.getGlobalHandler?.();
    g.ErrorUtils.setGlobalHandler((error: Error, isFatal) => {
      showCrash(isFatal ? '[FATAL]' : '[ERROR]', error);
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

// A throw inside an un-awaited async call (e.g. a background sync kicked off with `void someCall()`)
// never reaches ErrorUtils above -- it becomes an unhandled promise rejection instead, which Hermes/RN
// otherwise only logs quietly to a place nobody can read on a cashier's phone. Catching it here is what
// makes that class of bug show up as the same on-screen Alert instead of a silent freeze or app exit.
try {
  const tracking = require('promise/setimmediate/rejection-tracking') as {
    enable: (opts: { allRejections: boolean; onUnhandled: (id: number, error: unknown) => void; onHandled: () => void }) => void;
  };
  tracking.enable({
    allRejections: true,
    onUnhandled: (_id, error) => showCrash('[UNHANDLED PROMISE]', error),
    onHandled: () => {},
  });
} catch {
  // Older/newer RN versions may not ship this exact module path -- if it is missing, just skip the
  // extra coverage rather than let the require() itself break app startup.
}
