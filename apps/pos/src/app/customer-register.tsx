import { useEffect, useState } from 'react';
import { Link } from 'expo-router';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { Button, Field, Message } from '../components/ui';
import { useCustomerApp } from '../lib/customer/app-state';
import { fetchBranches, type BranchOption } from '../lib/customer/branches';
import { useLang } from '../lib/customer/i18n';
import { errorCode, say } from '../lib/customer/messages';
import { colors, fonts, space } from '../theme';

/** Loading the shop list, having it (one shop picked automatically, or several to choose from), or
 *  having failed to load it -- in which case we fall back to the old raw-code field rather than
 *  blocking registration entirely. */
type BranchesState =
  | { status: 'loading' }
  | { status: 'ready'; branches: BranchOption[]; selectedId: string }
  | { status: 'failed' };

export default function Register() {
  const app = useCustomerApp();
  const { lang, t } = useLang();
  const [branchesState, setBranchesState] = useState<BranchesState>({ status: 'loading' });
  const [manualBranchId, setManualBranchId] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetchBranches(app.core.apiUrl)
      .then((branches) => {
        if (cancelled) return;
        setBranchesState({ status: 'ready', branches, selectedId: branches[0]?.id ?? '' });
      })
      .catch(() => {
        if (!cancelled) setBranchesState({ status: 'failed' });
      });
    return () => {
      cancelled = true;
    };
  }, [app.core.apiUrl]);

  async function submit() {
    const branchId = branchesState.status === 'ready' ? branchesState.selectedId : manualBranchId.trim();
    setError('');
    setBusy(true);
    try {
      await app.register(branchId, name, phone, password);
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

        {branchesState.status === 'loading' ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, marginBottom: space.lg }}>
            <ActivityIndicator color={colors.accent} />
            <Text style={{ color: colors.muted, fontSize: 14 }}>{t('register.loadingShops')}</Text>
          </View>
        ) : null}

        {branchesState.status === 'ready' && branchesState.branches.length > 1 ? (
          <View style={{ marginBottom: space.lg }}>
            <Text style={{ color: colors.muted, fontSize: 13, marginBottom: space.xs }}>{t('register.chooseShop')}</Text>
            {branchesState.branches.map((b) => {
              const selected = b.id === branchesState.selectedId;
              return (
                <Pressable
                  key={b.id}
                  onPress={() => setBranchesState({ ...branchesState, selectedId: b.id })}
                  style={{
                    padding: space.md,
                    borderRadius: 10,
                    borderWidth: 1,
                    borderColor: selected ? colors.accent : colors.line,
                    backgroundColor: selected ? colors.accentSoft : colors.card,
                    marginBottom: space.xs,
                  }}
                >
                  <Text style={{ color: colors.text, fontFamily: selected ? fonts.semibold : fonts.medium }}>{b.name}</Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}

        {branchesState.status === 'ready' && branchesState.branches.length === 1 && branchesState.branches[0] ? (
          <Text style={{ color: colors.muted, fontSize: 13, marginBottom: space.lg }}>
            {t('register.shop')}: {branchesState.branches[0].name}
          </Text>
        ) : null}

        {branchesState.status === 'failed' ? (
          <Field label={t('register.branchId')} value={manualBranchId} onChangeText={setManualBranchId} autoCapitalize="none" autoCorrect={false} />
        ) : null}

        <Field label={t('register.name')} value={name} onChangeText={setName} autoCapitalize="words" />
        <Field label={t('register.phone')} value={phone} onChangeText={setPhone} autoCapitalize="none" autoCorrect={false} keyboardType="phone-pad" />
        <Field label={t('register.password')} value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" onSubmitEditing={submit} />
        {error ? <Message tone="danger" text={error} /> : null}
        <Button title={busy ? t('common.wait') : t('register.button')} onPress={submit} disabled={busy || branchesState.status === 'loading'} />
        <Link href="/" asChild>
          <Pressable style={{ alignSelf: 'center', padding: space.lg }}>
            <Text style={{ color: colors.accent, fontSize: 15, fontFamily: fonts.semibold }}>{t('register.haveAccount')}</Text>
          </Pressable>
        </Link>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
