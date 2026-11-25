import { useCallback, useEffect, useState } from 'react';
import { FlatList, Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import { formatRs } from '@retail-pos/core';
import type { BillSummary } from '@retail-pos/sync-client';
import { Button, EmptyState, Ionicons, Message, Pill, SearchBar, s } from '../components/ui';
import { useApp } from '../lib/app-state';
import { fill, useLang } from '../lib/i18n';
import { errorCode, say } from '../lib/messages';
import { colors, fonts, space, type } from '../theme';

const when = (iso: string) => {
  const d = new Date(iso);
  return `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
};

/** Pick the bill goods are coming back from. Owner and manager only; needs the internet. */
export default function Returns() {
  const { core, tick } = useApp();
  const { lang, t } = useLang();
  const [text, setText] = useState('');
  const [bills, setBills] = useState<BillSummary[]>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);

  const load = useCallback(
    async (search: string) => {
      setBusy(true);
      setError('');
      try {
        setBills(await core.returns.recentBills({ search }));
      } catch (e) {
        setBills(undefined);
        setError(say(errorCode(e), lang));
      } finally {
        setBusy(false);
      }
    },
    [core, lang],
  );

  // A short pause after typing, so one request is not sent for every letter. Also reloads after a return was made (tick).
  useEffect(() => {
    const timer = setTimeout(() => void load(text), text ? 350 : 0);
    return () => clearTimeout(timer);
  }, [text, load, tick]);

  if (!core.session.can('sales.refund')) {
    return (
      <View style={[s.screen, s.pad]}>
        <Message tone="warn" text={t('returns.permission')} />
        <Button title={t('common.back')} kind="secondary" onPress={() => router.back()} />
      </View>
    );
  }

  const nameOf = (b: BillSummary) => (b.customerId ? core.cache.customer(b.customerId)?.name : undefined);

  return (
    <View style={s.screen}>
      <View style={{ padding: space.md }}>
        <SearchBar placeholder={t('returns.searchPlaceholder')} value={text} onChangeText={setText} autoCorrect={false} />
      </View>
      {error ? (
        <View style={{ paddingHorizontal: space.md }}>
          <Message tone="danger" text={error} />
          <Button title={t('common.retry')} kind="secondary" onPress={() => load(text)} />
        </View>
      ) : null}
      <FlatList
        data={bills ?? []}
        keyExtractor={(b) => b.id}
        style={{ backgroundColor: colors.card, borderTopWidth: 1, borderTopColor: colors.line }}
        ItemSeparatorComponent={() => <View style={{ height: 1, backgroundColor: colors.line, marginLeft: space.lg }} />}
        ListEmptyComponent={
          busy ? (
            <EmptyState icon="hourglass-outline" title={t('returns.loading')} />
          ) : error ? undefined : (
            <EmptyState icon={text ? 'search' : 'receipt-outline'} title={text ? t('returns.noneFound') : t('returns.noneYet')} hint={text ? t('returns.searchHint') : undefined} />
          )
        }
        renderItem={({ item }) => {
          const who = nameOf(item);
          return (
            <Pressable onPress={() => router.push({ pathname: '/return-bill', params: { saleId: item.id } })} accessibilityLabel={fill(t('returns.pickLabel'), { no: item.receiptNo })} style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.lg, paddingVertical: space.md }}>
              <View style={{ flex: 1 }}>
                <Text style={[type.body, { fontWeight: '700', fontFamily: fonts.bold }]}>{fill(t('returnBill.billNo'), { no: item.receiptNo })}</Text>
                <Text style={type.small}>{fill(t('returns.summaryLine'), { when: when(item.soldAt), n: item.lines.length })}{who ? ` · ${who}` : ''}</Text>
              </View>
              {item.creditAmount > 0 ? <Pill tone="warn" text={t('common.udhaarPill')} /> : null}
              <Text style={[type.money, { fontSize: 16, marginLeft: space.sm }]}>{formatRs(item.netTotal)}</Text>
              <Ionicons name="chevron-forward" size={18} color={colors.faint} style={{ marginLeft: 6 }} />
            </Pressable>
          );
        }}
      />
    </View>
  );
}
