import { useState } from 'react';
import { Alert, Linking, Platform, ScrollView, Text, View } from 'react-native';
import { router } from 'expo-router';
import type { PaperWidth } from '@retail-pos/pos-kit';
import { Avatar, Button, Chip, Field, Message, Pill, Section, s } from '../../components/ui';
import { useApp } from '../../lib/app-state';
import { fill, useLang } from '../../lib/i18n';
import { colors, fonts, space, type } from '../../theme';

const RAWBT_PLAY_STORE = 'https://play.google.com/store/apps/details?id=ru.a402d.rawbtprinter';

const ROLE: Record<string, string> = { OWNER: 'Owner', MANAGER: 'Manager', CASHIER: 'Cashier' };

export default function More() {
  const app = useApp();
  const { core } = app;
  const { lang, setLang, t } = useLang();
  const user = core.session.user();

  const [shopName, setShopName] = useState(core.profile.shopName);
  const [address, setAddress] = useState(core.profile.address);
  const [phone, setPhone] = useState(core.profile.phone);
  const [footer, setFooter] = useState(core.profile.footer);
  const [paperWidth, setPaperWidth] = useState<PaperWidth>(core.profile.paperWidth);
  const [saved, setSaved] = useState('');

  function logout() {
    const waiting = core.outbox.pending().length;
    const text = waiting > 0 ? fill(t('more.logoutPendingWarning'), { n: waiting }) : t('more.logoutConfirm');
    if (Platform.OS === 'web') {
      if (globalThis.confirm?.(text)) void app.logout();
      return;
    }
    Alert.alert(t('common.logout'), text, [{ text: t('common.no') }, { text: t('common.logout'), style: 'destructive', onPress: () => void app.logout() }]);
  }

  return (
    <ScrollView style={s.screen} contentContainerStyle={{ paddingBottom: space.xxl }} keyboardShouldPersistTaps="handled">
      <View style={{ backgroundColor: colors.green, flexDirection: 'row', alignItems: 'center', padding: space.lg }}>
        <Avatar name={user?.name ?? '?'} />
        <View style={{ flex: 1 }}>
          <Text style={{ color: colors.onGreen, fontSize: 18, fontWeight: '700', fontFamily: fonts.bold }}>{user?.name}</Text>
          <Text style={{ color: colors.onGreenMuted, fontSize: 13 }}>{user?.identifier}</Text>
        </View>
        <Pill tone="onGreen" text={ROLE[user?.role ?? ''] ?? user?.role ?? ''} />
      </View>

      <View style={{ padding: space.md }}>
        <Section title={t('more.languageLabel')}>
          <View style={{ flexDirection: 'row', paddingTop: space.md, paddingBottom: space.sm }}>
            <Chip title="Roman Urdu" active={lang === 'ur'} onPress={() => setLang('ur')} />
            <Chip title="English" active={lang === 'en'} onPress={() => setLang('en')} />
          </View>
        </Section>

        {core.session.can('purchases.manage') ? (
          <Section title="Suppliers" footer={t('more.suppliersFooter')}>
            <View style={{ paddingVertical: space.md }}>
              <Button title={t('more.viewSuppliers')} kind="dark" icon="people-outline" onPress={() => router.push('/suppliers')} />
            </View>
          </Section>
        ) : null}

        {core.session.can('reports.view') ? (
          <Section title="Reports" footer={t('more.reportsFooter')}>
            <View style={{ paddingVertical: space.md }}>
              <Button title={t('more.viewReports')} kind="dark" icon="bar-chart-outline" onPress={() => router.push('/reports')} />
            </View>
          </Section>
        ) : null}

        {core.session.can('sales.refund') ? (
          <Section title={t('stack.returns')} footer={t('more.returnsFooter')}>
            <View style={{ paddingVertical: space.md }}>
              <Button title={t('more.viewReturns')} kind="dark" icon="return-down-back-outline" onPress={() => router.push('/returns')} />
            </View>
          </Section>
        ) : null}

        {core.session.can('cashbook.manage') ? (
          <Section title="Cashbook" footer={t('more.cashbookFooter')}>
            <View style={{ paddingVertical: space.md }}>
              <Button title={t('more.viewCashbook')} kind="dark" icon="wallet-outline" onPress={() => router.push('/cashbook')} />
            </View>
          </Section>
        ) : null}

        {core.session.can('settings.manage') || user?.role !== 'CASHIER' ? (
          <Section title={t('more.shopDetailsTitle')}>
            <View style={{ paddingTop: space.md }}>
              <Field label={t('more.shopNameLabel')} value={shopName} onChangeText={setShopName} />
              <Field label={t('common.address')} value={address} onChangeText={setAddress} />
              <Field label={t('common.phone')} value={phone} onChangeText={setPhone} keyboardType="phone-pad" />
              <Field label={t('more.receiptFooterLabel')} value={footer} onChangeText={setFooter} />
              <Text style={[type.small, { marginTop: space.sm, marginBottom: 4 }]}>{t('more.paperWidthLabel')}</Text>
              <View style={{ flexDirection: 'row', paddingBottom: space.sm }}>
                <Chip title={t('more.paperWidth58')} active={paperWidth === 32} onPress={() => setPaperWidth(32)} />
                <Chip title={t('more.paperWidth80')} active={paperWidth === 42 || paperWidth === 48} onPress={() => setPaperWidth(48)} />
              </View>
              {saved ? <Message tone="ok" text={saved} /> : null}
              <Button
                title={t('common.saveButton')}
                kind="dark"
                icon="save-outline"
                style={{ marginBottom: space.md }}
                onPress={async () => {
                  await app.saveProfile({ shopName, address, phone, footer, paperWidth });
                  setSaved(t('common.savedDone'));
                }}
              />
            </View>
          </Section>
        ) : null}

        {core.session.can('settings.manage') || user?.role !== 'CASHIER' ? (
          <Section title={t('more.bluetoothPrinterTitle')} footer={t('more.bluetoothPrinterFooter')}>
            <View style={{ paddingVertical: space.md }}>
              <Button title={t('more.installRawbt')} kind="dark" icon="print-outline" onPress={() => void Linking.openURL(RAWBT_PLAY_STORE)} />
            </View>
          </Section>
        ) : null}

        <Section title="Server" footer={t('more.serverFooter')}>
          <View style={{ paddingVertical: space.md }}>
            <Text style={type.small}>{core.apiUrl}</Text>
          </View>
        </Section>

        <Button title={t('common.logout')} kind="danger" icon="log-out-outline" onPress={logout} />
        <Text style={[type.small, { textAlign: 'center', marginTop: space.lg }]}>Retail POS v0.1 · YOURSTECHHUB</Text>
      </View>
    </ScrollView>
  );
}
