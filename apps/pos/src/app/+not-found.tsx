import { Redirect } from 'expo-router';

/**
 * Hosting environments (e.g. a browser preview served from a path other than
 * the app's bare root) can land the router on a path that doesn't match any
 * declared screen. Rather than showing Expo Router's default "Unmatched
 * Route" page, send the user back to the root so the normal signed-in/
 * signed-out redirect in _layout.tsx takes over.
 */
export default function NotFound() {
  return <Redirect href="/" />;
}
