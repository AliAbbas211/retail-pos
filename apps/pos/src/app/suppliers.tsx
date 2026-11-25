import { useCallback, useEffect, useState } from 'react';
import { FlatList, Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import { formatRs } from '@retail-pos/core';
import type { SupplierView } from '@retail-pos/sync-client';
import { Button, EmptyState, Ionicons, Message, SearchBar, s } from '../components/ui';
import { useApp } from '../lib/app-state';
import { fill, useLang } from '../lib/i18n';
import { errorCode, say } from '../lib/messages';
import { colors, fonts, space, type } from '../theme';

/** Suppliers: who to buy from, and what we owe them. Owner and manager only; needs the internet. */
export default function Suppliers() {
  const { core, tick } = useApp();
  const { lang, t } = useLang();
  const [text, setText] = useState('');
  const [suppliers, setSuppliers] = useState<SupplierView[]>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);

  const load = useCallback(
    async (search: string) => {
      setBusy(true);
      setError('');
      try {
        setSuppliers(await core.purchasing.listSuppliers(search));
      } catch (e) {
        setSuppliers(undefined);
        setError(say(errorCode(e), lang));
      } finally {
        setBusy(false);
      }
    },
    [core, lang],
  );

  useEffect(() => {
    const timer = setTimeout(() => void load(text), text ? 350 : 0);
    return () => clearTimeout(timer);
  }, [text, load, tick]);

  if (!core.session.can('purchases.manage')) {
    return (
      <View style={[s.screen, s.pad]}>
        <Message tone="warn" text={t('suppliers.permission')} />
        <Button title={t('common.back')} kind="secondary" onPress={() => router.back()} />
      </View>
    );
  }

  return (
    <View style={s.screen}>
      <View style={{ padding: space.md, flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
        <SearchBar placeholder={t('suppliers.searchPlaceholder')} value={text} onChangeText={setText} autoCorrect={false} />
        <Button title={t('common.newLabel')} icon="add" kind="secondary" small onPress={() => router.push({ pathname: '/new-supplier', params: { search: text } })} />
      </View>
      {error ? (
        <View style={{ paddingHorizontal: space.md }}>
          <Message tone="danger" text={error} />
          <Button title={t('common.retry')} kind="secondary" onPress={() => load(text)} />
        </View>
      ) : null}
      <FlatList
        data={suppliers ?? []}
        keyExtractor={(s) => s.id}
        style={{ backgroundColor: colors.card, borderTopWidth: 1, borderTopColor: colors.line }}
        ItemSeparatorComponent={() => <View style={{ height: 1, backgroundColor: colors.line, marginLeft: space.lg }} />}
        ListEmptyComponent={
          busy ? (
            <EmptyState icon="hourglass-outline" title={t('suppliers.loading')} />
          ) : error ? undefined : (
            <EmptyState icon={text ? 'search' : 'people-outline'} title={text ? t('suppliers.noneFound') : t('suppliers.noneYet')} hint={text ? undefined : t('suppliers.createHint')} />
          )
        }
        renderItem={({ item }) => (
          <Pressable onPress={() => router.push({ pathname: '/supplier', params: { id: item.id } })} accessibilityLabel={fill(t('suppliers.openLabel'), { name: item.name })} style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.lg, paddingVertical: space.md }}>
            <View style={{ flex: 1 }}>
              <Text style={[type.body, { fontWeight: '700', fontFamily: fonts.bold }]}>{item.name}</Text>
              {item.phone ? <Text style={type.small}>{item.phone}</Text> : null}
            </View>
            <Text style={[type.money, { fontSize: 16, color: item.payable > 0 ? colors.danger : colors.ok }]}>{formatRs(item.payable)}</Text>
            <Ionicons name="chevron-forward" size={18} color={colors.faint} style={{ marginLeft: 6 }} />
          </Pressable>
        )}
      />
    </View>
  );
}
