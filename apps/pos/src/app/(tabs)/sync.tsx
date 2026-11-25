import { ScrollView, Text, View } from 'react-native';
import { Button, EmptyState, Ionicons, Pill, Row, Section, s, type IconName } from '../../components/ui';
import { useApp } from '../../lib/app-state';
import { fill, useLang } from '../../lib/i18n';
import { say } from '../../lib/messages';
import { colors, fonts, space, type } from '../../theme';

export default function Sync() {
  const { core, tick, refresh, syncing, syncNow, lastReport } = useApp();
  const { lang, t } = useLang();
  void tick;

  const STATUS: Record<string, { text: string; icon: IconName; tone: 'ok' | 'warn' }> = {
    OK: { text: t('sync.statusOk'), icon: 'checkmark-circle', tone: 'ok' },
    OFFLINE: { text: t('sync.statusOffline'), icon: 'cloud-offline', tone: 'warn' },
    AUTH_REQUIRED: { text: t('sync.statusAuthRequired'), icon: 'lock-closed', tone: 'warn' },
    SERVER_ERROR: { text: t('sync.statusServerError'), icon: 'alert-circle', tone: 'warn' },
  };

  const OPS: Record<string, string> = { SALE: t('sync.opSale'), SALE_RETURN: t('sync.opSaleReturn'), CUSTOMER_PAYMENT: t('sync.opCustomerPayment'), CASH_ENTRY: t('sync.opCashEntry') };

  const waiting = core.outbox.pending();
  const review = core.outbox.review();
  const last = core.cache.lastSyncedAt();
  const st = lastReport ? STATUS[lastReport.status] : undefined;

  return (
    <ScrollView style={s.screen} contentContainerStyle={{ paddingBottom: space.xxl }}>
      <View style={{ backgroundColor: colors.green, padding: space.lg }}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Ionicons name={st?.icon ?? 'sync'} size={28} color={st?.tone === 'warn' ? colors.primary : colors.onGreen} style={{ marginRight: space.md }} />
          <View style={{ flex: 1 }}>
            <Text style={{ color: colors.onGreen, fontSize: 17, fontWeight: '700', fontFamily: fonts.bold }}>{st?.text ?? t('sync.neverSynced')}</Text>
            <Text style={{ color: colors.onGreenMuted, fontSize: 13 }}>{fill(t('sync.lastSync'), { when: last ? new Date(last).toLocaleString() : t('sync.never') })}</Text>
          </View>
        </View>
        <View style={{ height: space.lg }} />
        <Button title={syncing ? t('sync.syncing') : t('sync.syncNow')} icon="sync" disabled={syncing} onPress={() => void syncNow(true)} />
      </View>

      <View style={{ padding: space.md }}>
        <Section>
          <Row left={t('sync.pendingToSend')} right={String(waiting.length)} bold />
          <Row left={t('sync.needsReview')} right={String(review.length)} bold color={review.length ? colors.danger : undefined} last />
        </Section>

        {review.length > 0 ? (
          <View style={{ marginBottom: space.lg }}>
            <Text style={type.heading}>{t('sync.rejectedTitle')}</Text>
            <Text style={[type.small, { marginBottom: space.md }]}>{t('sync.rejectedHint')}</Text>
            {review.map((op) => (
              <View key={op.clientId} style={{ backgroundColor: colors.card, borderRadius: 16, borderWidth: 1, borderColor: colors.line, borderLeftWidth: 4, borderLeftColor: colors.danger, padding: space.lg, marginBottom: space.md }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                  <Text style={[type.body, { fontWeight: '700', fontFamily: fonts.bold }]}>{OPS[op.type] ?? op.type}</Text>
                  <Text style={type.small}>{new Date(op.createdAt).toLocaleString()}</Text>
                </View>
                <Text style={{ color: colors.danger, marginVertical: space.sm, fontSize: 15 }}>{say(op.error?.code ?? 'UNKNOWN', lang)}</Text>
                <View style={{ flexDirection: 'row', gap: space.sm }}>
                  <Button title={t('sync.resend')} kind="secondary" small style={{ flex: 1 }} onPress={async () => { await core.outbox.retryReview(op.clientId); refresh(); void syncNow(true); }} />
                  <Button title={t('sync.discard')} kind="danger" small style={{ flex: 1 }} onPress={async () => { await core.outbox.discard(op.clientId); refresh(); }} />
                </View>
              </View>
            ))}
          </View>
        ) : null}

        {waiting.length > 0 ? (
          <Section title={t('sync.toSendTitle')}>
            {waiting.slice(0, 50).map((op, i, arr) => (
              <View key={op.clientId} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 52, borderBottomWidth: i === arr.length - 1 ? 0 : 1, borderBottomColor: colors.line }}>
                <View>
                  <Text style={[type.body, { fontWeight: '600', fontFamily: fonts.semibold }]}>{OPS[op.type] ?? op.type}</Text>
                  <Text style={type.small}>{new Date(op.createdAt).toLocaleString()}</Text>
                </View>
                {op.attempts > 0 ? <Pill tone="warn" text={fill(t('sync.attemptsCount'), { n: op.attempts })} /> : <Pill text={t('sync.waiting')} />}
              </View>
            ))}
          </Section>
        ) : review.length === 0 ? (
          <EmptyState icon="cloud-done-outline" title={t('sync.allSynced')} hint={t('sync.allSyncedHint')} />
        ) : null}
      </View>
    </ScrollView>
  );
}
