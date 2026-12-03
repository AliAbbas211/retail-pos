import { useState } from 'react';
import { Link } from 'expo-router';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { Button, Field, Ionicons, Message } from '../components/ui';
import { useCustomerApp } from '../lib/customer/app-state';
import { useLang } from '../lib/customer/i18n';
import { errorCode, say } from '../lib/customer/messages';
import { colors, fonts, radius, space } from '../theme';

export default function Login() {
  const app = useCustomerApp();
  const { lang, t } = useLang();
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [server, setServer] = useState(app.core.apiUrl);
  const [showServer, setShowServer] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit() {
    setError('');
    setBusy(true);
    try {
      if (showServer && server.trim() !== app.core.apiUrl) {
        await app.setApiUrl(server);
        setError(t('login.serverChanged'));
        return;
      }
      await app.login(phone, password);
    } catch (e) {
      setError(say(errorCode(e), lang));
    } finally {
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.green }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={{ flexGrow: 1 }} keyboardShouldPersistTaps="handled">
        <View style={{ paddingTop: 72, paddingBottom: 40, paddingHorizontal: space.xl }}>
          <View style={{ width: 56, height: 56, borderRadius: radius.md, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', marginBottom: space.lg }}>
            <Ionicons name="bag-handle" size={30} color={colors.primaryText} />
          </View>
          <Text style={{ color: colors.onGreen, fontSize: 30, fontWeight: '800', fontFamily: fonts.extrabold }}>{t('login.appName')}</Text>
          <Text style={{ color: colors.onGreenMuted, fontSize: 16, marginTop: 4 }}>{t('login.tagline')}</Text>
        </View>
        <View style={{ flex: 1, backgroundColor: colors.bg, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: space.xl, paddingTop: space.xxl }}>
          <Field label={t('login.phone')} value={phone} onChangeText={setPhone} autoCapitalize="none" autoCorrect={false} keyboardType="phone-pad" />
          <Field label={t('login.password')} value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" onSubmitEditing={submit} />
          {showServer ? <Field label={t('login.serverAddress')} value={server} onChangeText={setServer} autoCapitalize="none" autoCorrect={false} keyboardType="url" /> : null}
          {error ? <Message tone="danger" text={error} /> : null}
          <Button title={busy ? t('common.wait') : t('login.loginButton')} onPress={submit} disabled={busy} />
          <Link href="/customer-register" asChild>
            <Pressable style={{ alignSelf: 'center', padding: space.lg }}>
              <Text style={{ color: colors.accent, fontSize: 15, fontFamily: fonts.semibold }}>{t('login.noAccount')}</Text>
            </Pressable>
          </Link>
          <Pressable onPress={() => setShowServer((v) => !v)} style={{ alignSelf: 'center', padding: space.sm }}>
            <Text style={{ color: colors.muted, fontSize: 13 }}>{showServer ? t('login.hideServer') : t('login.showServer')}</Text>
          </Pressable>
          <Link href="/login" asChild>
            <Pressable style={{ alignSelf: 'center', padding: space.sm }}>
              <Text style={{ color: colors.muted, fontSize: 13 }}>{t('login.staffLogin')}</Text>
            </Pressable>
          </Link>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
