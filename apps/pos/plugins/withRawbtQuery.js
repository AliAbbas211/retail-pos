const { withAndroidManifest } = require('expo/config-plugins');

/**
 * Android 11+ hides other apps from `Linking.canOpenURL()`/`openURL()` unless the caller declares, up front in the
 * manifest, which apps or intents it means to query. Without this, `canOpenURL('rawbt:...')` in receipt.tsx always
 * comes back false — even with a Bluetooth print-bridge app (RawBT and the like) installed and paired — so the app
 * silently skips direct ESC/POS printing and falls back to the plain print dialog every single time.
 *
 * This declares the query by intent (VIEW + the `rawbt:` scheme) rather than by package name, so it keeps working
 * with any print-bridge app that registers that scheme, not just one specific app.
 */
module.exports = function withRawbtQuery(config) {
  return withAndroidManifest(config, (config) => {
    const manifest = config.modResults.manifest;
    if (!Array.isArray(manifest.queries)) manifest.queries = [{}];
    const queries = manifest.queries[0];
    if (!Array.isArray(queries.intent)) queries.intent = [];
    const alreadyThere = queries.intent.some((intent) =>
      Array.isArray(intent.data) && intent.data.some((d) => d.$ && d.$['android:scheme'] === 'rawbt'),
    );
    if (!alreadyThere) {
      queries.intent.push({
        action: [{ $: { 'android:name': 'android.intent.action.VIEW' } }],
        data: [{ $: { 'android:scheme': 'rawbt' } }],
      });
    }
    return config;
  });
};
