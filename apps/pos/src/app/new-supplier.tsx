import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { PurchasingError } from '@retail-pos/sync-client';
import { Button, Field, Message, Section, s } from '../components/ui';
import { useApp } from '../lib/app-state';
import { useLang } from '../lib/i18n';
import { errorCode, say } from '../lib/messages';
import { fonts, space } from '../theme';

/** Add a supplier. Owner and manager only; needs the internet. */
export default function NewSupplier() {
  const { core } = useApp();
  const { lang, t } = useLang();
  const { search } = useLocalSearchParams<{ search?: string }>();
  const [name, setName] = useState(search ?? '');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const ready = name.trim().length > 0;

  async function save() {
    if (!ready) return;
    setBusy(true);
    setError('');
    try {
      const made = await core.purchasing.createSupplier({ name, ...(phone.trim() && { phone }), ...(address.trim() && { address }) });
      router.replace({ pathname: '/supplier', params: { id: made.id } });
    } catch (e) {
      setError(e instanceof PurchasingError && e.code === 'NAME_TAKEN' ? t('newSupplier.alreadyExists') : say(errorCode(e), lang));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={s.screen}>
      <ScrollView contentContainerStyle={{ padding: space.md, paddingBottom: space.xl }} keyboardShouldPersistTaps="handled">
        <Section title={t('newSupplier.title')}>
          <View style={{ paddingTop: space.md }}>
            <Field label={t('common.name')} value={name} onChangeText={setName} placeholder={t('newSupplier.namePlaceholder')} autoFocus />
            <Field label={t('common.phoneOptional')} value={phone} onChangeText={setPhone} keyboardType="phone-pad" />
            <Field label={t('common.addressOptional')} value={address} onChangeText={setAddress} />
          </View>
        </Section>
        {error ? <Message tone="danger" text={error} /> : null}
      </ScrollView>
      <View style={{ padding: space.md, backgroundColor: 'transparent' }}>
        <Button title={busy ? t('common.wait') : t('newSupplier.saveButton')} icon="checkmark-circle" disabled={!ready || busy} onPress={save} />
      </View>
    </View>
  );
}
