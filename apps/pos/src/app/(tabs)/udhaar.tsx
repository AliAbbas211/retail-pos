import { useMemo, useState } from 'react';
import { FlatList, Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import { formatRs } from '@retail-pos/core';
import { Avatar, Button, EmptyState, Ionicons, SearchBar, s } from '../../components/ui';
import { useApp } from '../../lib/app-state';
import { fill, useLang } from '../../lib/i18n';
import { colors, fonts, space, type } from '../../theme';

export default function Udhaar() {
  const { core, tick } = useApp();
  const { t } = useLang();
  const [text, setText] = useState('');

  const all = useMemo(() => core.cache.customers().map((c) => core.shop.customer(c.id) ?? c), [core, tick]);
  const owed = useMemo(() => all.reduce((a, c) => a + Math.max(0, c.udhaarBalance), 0), [all]);
  const debtors = useMemo(() => all.filter((c) => c.udhaarBalance > 0).length, [all]);
  const customers = useMemo(() => {
    const q = text.trim().toLowerCase();
    return all
      .filter((c) => (q ? c.name.toLowerCase().includes(q) || c.phone.includes(q) : true))
      .sort((a, b) => b.udhaarBalance - a.udhaarBalance)
      .slice(0, 100);
  }, [all, text]);

  return (
    <View style={s.screen}>
      <View style={{ backgroundColor: colors.green, paddingHorizontal: space.lg, paddingTop: space.sm, paddingBottom: space.lg }}>
        <Text style={{ color: colors.onGreenMuted, fontSize: 14 }}>{t('udhaar.totalOwed')}</Text>
        <Text style={[type.money, { color: colors.onGreen, fontSize: 34 }]}>{formatRs(owed)}</Text>
        <Text style={{ color: colors.onGreenMuted, fontSize: 14 }}>{fill(t('udhaar.debtorCount'), { n: debtors })}</Text>
      </View>
      <View style={{ padding: space.md, flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
        <SearchBar placeholder={t('udhaar.searchPlaceholder')} value={text} onChangeText={setText} autoCorrect={false} />
        <Button title={t('common.newLabel')} icon="person-add-outline" kind="secondary" small onPress={() => router.push({ pathname: '/new-customer', params: { search: text } })} />
      </View>
      <FlatList
        data={customers}
        keyExtractor={(c) => c.id}
        style={{ backgroundColor: colors.card, borderTopWidth: 1, borderTopColor: colors.line }}
        ItemSeparatorComponent={() => <View style={{ height: 1, backgroundColor: colors.line, marginLeft: 72 }} />}
        ListEmptyComponent={<EmptyState icon={text ? 'search' : 'people-outline'} title={text ? t('udhaar.noneFound') : t('udhaar.noneYet')} hint={text ? t('udhaar.createHintSearch') : t('udhaar.createHintEmpty')} />}
        renderItem={({ item }) => (
          <Pressable onPress={() => router.push({ pathname: '/customer', params: { id: item.id } })} style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.lg, paddingVertical: space.md }}>
            <Avatar name={item.name} />
            <View style={{ flex: 1 }}>
              <Text style={[type.body, { fontWeight: '600', fontFamily: fonts.semibold }]}>{item.name}</Text>
              <Text style={type.small}>{item.phone}</Text>
            </View>
            <Text style={[type.money, { fontSize: 16, color: item.udhaarBalance > 0 ? colors.danger : colors.ok }]}>{formatRs(item.udhaarBalance)}</Text>
            <Ionicons name="chevron-forward" size={18} color={colors.faint} style={{ marginLeft: 6 }} />
          </Pressable>
        )}
      />
    </View>
  );
}
