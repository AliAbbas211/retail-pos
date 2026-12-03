import { Alert, Text, View } from 'react-native';
import { Button, Row, Section, s } from '../../../components/ui';
import { useCustomerApp } from '../../../lib/customer/app-state';
import { useLang } from '../../../lib/customer/i18n';
import { colors, space, type } from '../../../theme';

export default function Account() {
  const { account, logout } = useCustomerApp();
  const { lang, setLang, t } = useLang();

  function confirmLogout() {
    Alert.alert(t('account.logoutConfirm'), undefined, [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('account.logout'), style: 'destructive', onPress: () => void logout() },
    ]);
  }

  return (
    <View style={[s.screen, s.pad]}>
      <Section title={t('tabs.account')}>
        <Row left={t('account.phone')} right={account?.phone ?? ''} last />
      </Section>
      <View style={{ flexDirection: 'row', gap: space.sm, marginBottom: space.lg }}>
        <View style={{ flex: 1 }}>
          <Button title="اردو" kind={lang === 'ur' ? 'dark' : 'secondary'} onPress={() => setLang('ur')} small />
        </View>
        <View style={{ flex: 1 }}>
          <Button title="English" kind={lang === 'en' ? 'dark' : 'secondary'} onPress={() => setLang('en')} small />
        </View>
      </View>
      <Button title={t('account.logout')} kind="danger" onPress={confirmLogout} />
      <Text style={[type.small, { textAlign: 'center', marginTop: space.lg }]}>Retail POS · YOURSTECHHUB</Text>
    </View>
  );
}
