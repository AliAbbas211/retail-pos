import { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { formatRs } from '@retail-pos/core';
import { CatalogError, normalizePhone } from '@retail-pos/sync-client';
import { customerPrefill, parseRupees } from '@retail-pos/pos-kit';
import { Button, Field, Message, Section, s } from '../components/ui';
import { useApp } from '../lib/app-state';
import { fill, useLang } from '../lib/i18n';
import { errorCode, say } from '../lib/messages';
import { colors, fonts, space, type } from '../theme';

/**
 * Add a customer (for udhaar and points). Anyone who can bill may do it, but it needs the internet,
 * because every phone has to see the same customers. `search` carries what the cashier had typed when they found nobody.
 */
export default function NewCustomer() {
  const { core, dispatch, refresh } = useApp();
  const { lang, t } = useLang();
  const params = useLocalSearchParams<{ search?: string; forBill?: string }>();
  const start = customerPrefill(params.search ?? '');

  const [name, setName] = useState(start.name);
  const [phone, setPhone] = useState(start.phone);
  const [limit, setLimit] = useState('');
  const [error, setError] = useState('');
  const [taken, setTaken] = useState<{ id: string; name: string } | undefined>();
  const [busy, setBusy] = useState(false);

  const phoneOk = normalizePhone(phone) !== undefined;
  const limitPaisa = limit.trim() ? parseRupees(limit) : undefined;
  const ready = name.trim().length > 0 && phoneOk && !(limit.trim() && limitPaisa === undefined);

  function pick(id: string) {
    refresh();
    if (params.forBill === '1') dispatch({ type: 'setCustomer', customerId: id });
    router.back();
  }

  async function save() {
    if (!ready) return;
    setBusy(true);
    setError('');
    setTaken(undefined);
    try {
      const made = await core.catalog.createCustomer({ name, phone, ...(limitPaisa !== undefined && { creditLimit: limitPaisa }) });
      pick(made.id);
    } catch (e) {
      if (e instanceof CatalogError && e.code === 'PHONE_TAKEN') {
        if (e.existing) setTaken({ id: e.existing.id, name: e.existing.name });
        setError(e.existing ? fill(t('newCustomer.phoneBelongsTo'), { name: e.existing.name }) : say('PHONE_TAKEN', lang));
      } else setError(say(errorCode(e), lang));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={s.screen}>
      <ScrollView contentContainerStyle={{ padding: space.md, paddingBottom: space.xl }} keyboardShouldPersistTaps="handled">
        <Section title={t('newCustomer.title')}>
          <View style={{ paddingTop: space.md }}>
            <Field label={t('common.name')} value={name} onChangeText={setName} placeholder={t('newCustomer.namePlaceholder')} autoFocus={!start.name} />
            <Field label={t('newCustomer.phoneLabel')} value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder={t('newCustomer.phonePlaceholder')} hint={phone.trim() && !phoneOk ? t('newCustomer.phoneInvalidHint') : t('newCustomer.phoneUniqueHint')} />
          </View>
        </Section>

        <Section title={t('newCustomer.creditLimitTitle')} footer={t('newCustomer.creditLimitFooter')}>
          <View style={{ paddingTop: space.md }}>
            <Field label={t('newCustomer.maxCreditLabel')} value={limit} onChangeText={setLimit} keyboardType="decimal-pad" placeholder={t('newCustomer.maxCreditPlaceholder')} />
            {limitPaisa !== undefined ? <Text style={[type.small, { color: colors.ok, fontWeight: '600', fontFamily: fonts.semibold, marginBottom: space.sm }]}>{fill(t('newCustomer.creditUpTo'), { amt: formatRs(limitPaisa) })}</Text> : null}
          </View>
        </Section>
      </ScrollView>
      <View style={{ padding: space.md, backgroundColor: colors.card, borderTopWidth: 1, borderTopColor: colors.line }}>
        {error ? <Message tone="danger" text={error} /> : null}
        {taken ? (
          <View style={{ marginBottom: space.sm }}>
            <Button title={fill(t('newCustomer.pickExisting'), { name: taken.name })} kind="secondary" onPress={() => pick(taken.id)} />
          </View>
        ) : null}
        <Button title={busy ? t('common.wait') : params.forBill === '1' ? t('newCustomer.createAndApply') : t('newCustomer.createButton')} icon="checkmark-circle" disabled={busy || !ready} onPress={save} />
      </View>
    </View>
  );
}
