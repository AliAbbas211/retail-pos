import { useState } from 'react';
import { Link } from 'expo-router';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { Button, Field, Message } from '../components/ui';
import { useCustomerApp } from '../lib/customer/app-state';
import { useLang } from '../lib/customer/i18n';
import { errorCode, say } from '../lib/customer/messages';
import { colors, fonts, space } from '../theme';

export default function Register() {
  const app = useCustomerApp();
  const { lang, t } = useLang();
  const [branchId, setBranchId] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit() {
    setError('');
    setBusy(true);
    try {
      await app.register(branchId.trim(), name, phone, password);
    } catch (e) {
      setError(say(errorCode(e), lang));
    } finally {
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={{ flexGrow: 1, padding: space.xl, paddingTop: space.xxl }} keyboardShouldPersistTaps="handled">
        <Text style={{ fontSize: 24, fontFamily: fonts.extrabold, color: colors.text, marginBottom: space.lg }}>{t('register.title')}</Text>
        <Field label={t('register.branchId')} value={branchId} onChangeText={setBranchId} autoCapitalize="none" autoCorrect={false} />
        <Field label={t('register.name')} value={name} onChangeText={setName} autoCapitalize="words" />
        <Field label={t('register.phone')} value={phone} onChangeText={setPhone} autoCapitalize="none" autoCorrect={false} keyboardType="phone-pad" />
        <Field label={t('register.password')} value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" onSubmitEditing={submit} />
        {error ? <Message tone="danger" text={error} /> : null}
        <Button title={busy ? t('common.wait') : t('register.button')} onPress={submit} disabled={busy} />
        <Link href="/" asChild>
          <Pressable style={{ alignSelf: 'center', padding: space.lg }}>
            <Text style={{ color: colors.accent, fontSize: 15, fontFamily: fonts.semibold }}>{t('register.haveAccount')}</Text>
          </Pressable>
        </Link>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
