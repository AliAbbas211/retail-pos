import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Platform, ScrollView, Text, View } from 'react-native';
import { router } from 'expo-router';
import { formatRs } from '@retail-pos/core';
import { parseRupees } from '@retail-pos/pos-kit';
import type { CashClosingRecord, CashDaySummaryView, CashEntry } from '@retail-pos/sync-client';
import { Button, EmptyState, Field, Message, Pill, Row, s } from '../components/ui';
import { useApp } from '../lib/app-state';
import { fill, useLang } from '../lib/i18n';
import { errorCode, say } from '../lib/messages';
import { colors, space, type } from '../theme';

/** Shop day (UTC+5, same as core's reports/cashbook), for "aaj" — mirrors packages/core/src/reports.ts's OFFSET_MINUTES. */
const todayShopDate = () => new Date(Date.now() + 300 * 60_000).toISOString().slice(0, 10);
const newCashId = () => `cash-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

const when = (iso: string) => {
  const d = new Date(iso);
  return `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
};

const METHOD_LABEL: Record<string, string> = { CASH: 'Cash', CARD: 'Card', EASYPAISA: 'Easypaisa', JAZZCASH: 'JazzCash', BANK_TRANSFER: 'Bank transfer' };
const METHODS = ['CASH', 'CARD', 'EASYPAISA', 'JAZZCASH', 'BANK_TRANSFER'] as const;
const STATUS_TONE = { BALANCED: 'ok', SHORT: 'danger', OVER: 'warn' } as const;

type Msg = { tone: 'ok' | 'danger'; text: string } | undefined;

/** Owner/manager's rozana ka hisaab: the day's numbers, kharcha, owner cash in/out, and closing the day. Needs the internet. */
export default function Cashbook() {
  const app = useApp();
  const { core } = app;
  const { lang, t } = useLang();
  const today = todayShopDate();

  const [summary, setSummary] = useState<CashDaySummaryView>();
  const [entries, setEntries] = useState<CashEntry[]>();
  const [closings, setClosings] = useState<CashClosingRecord[]>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);

  const [expAmount, setExpAmount] = useState('');
  const [expCategory, setExpCategory] = useState('');
  const [expMsg, setExpMsg] = useState<Msg>();

  const [cashAmount, setCashAmount] = useState('');
  const [cashMsg, setCashMsg] = useState<Msg>();
  const cashId = useRef(newCashId());

  const [counted, setCounted] = useState('');
  const [closeMsg, setCloseMsg] = useState<Msg>();
  const [closing, setClosingBusy] = useState(false);
  const closeId = useRef(newCashId());

  const load = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      const [s1, e1, c1] = await Promise.all([core.cashbook.summary(today), core.cashbook.entries(today), core.cashbook.closings()]);
      setSummary(s1);
      setEntries(e1);
      setClosings(c1);
    } catch (err) {
      setError(say(errorCode(err), lang));
    } finally {
      setBusy(false);
    }
  }, [core, lang, today]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!core.session.can('cashbook.manage')) {
    return (
      <View style={[s.screen, s.pad]}>
        <Message tone="warn" text={t('cashbook.permission')} />
        <Button title={t('common.back')} kind="secondary" onPress={() => router.back()} />
      </View>
    );
  }

  async function addExpense() {
    const paisa = parseRupees(expAmount);
    if (!paisa) return setExpMsg({ tone: 'danger', text: say('AMOUNT_INVALID', lang) });
    try {
      await core.shop.recordExpense({ amount: paisa, ...(expCategory.trim() && { category: expCategory.trim() }) });
      setExpAmount('');
      setExpCategory('');
      setExpMsg({ tone: 'ok', text: t('cashbook.expenseSaved') });
      app.refresh();
      await app.syncNow();
      void load();
    } catch (e) {
      setExpMsg({ tone: 'danger', text: say(errorCode(e), lang) });
    }
  }

  async function addCash(kind: 'CASH_IN' | 'CASH_OUT') {
    const paisa = parseRupees(cashAmount);
    if (!paisa) return setCashMsg({ tone: 'danger', text: say('AMOUNT_INVALID', lang) });
    try {
      await core.cashbook.addEntry({ clientId: cashId.current, kind, amount: paisa });
      cashId.current = newCashId();
      setCashAmount('');
      setCashMsg({ tone: 'ok', text: kind === 'CASH_IN' ? t('cashbook.cashInSaved') : t('cashbook.cashOutSaved') });
      void load();
    } catch (e) {
      setCashMsg({ tone: 'danger', text: say(errorCode(e), lang) });
    }
  }

  async function closeDay(countedCash: number) {
    setClosingBusy(true);
    setCloseMsg(undefined);
    try {
      await core.cashbook.close({ clientId: closeId.current, countedCash });
      closeId.current = newCashId();
      setCounted('');
      void load();
    } catch (e) {
      setCloseMsg({ tone: 'danger', text: say(errorCode(e), lang) });
    } finally {
      setClosingBusy(false);
    }
  }

  function confirmClose() {
    const paisa = parseRupees(counted);
    if (paisa === undefined) return setCloseMsg({ tone: 'danger', text: say('AMOUNT_INVALID', lang) });
    const text = fill(t('cashbook.closeConfirm'), { expected: summary ? formatRs(summary.expectedCash) : '' });
    const go = () => void closeDay(paisa);
    if (Platform.OS === 'web') {
      if (globalThis.confirm?.(text)) go();
      return;
    }
    Alert.alert(t('cashbook.closeDayTitle'), text, [{ text: t('common.cancel') }, { text: t('cashbook.closeDayButton'), style: 'destructive', onPress: go }]);
  }

  const KIND_LABEL: Record<string, string> = { EXPENSE: t('cashbook.kindExpense'), CASH_IN: t('cashbook.kindCashIn'), CASH_OUT: t('cashbook.kindCashOut') };
  const STATUS_LABEL: Record<CashClosingRecord['status'], string> = { BALANCED: t('cashbook.statusBalanced'), SHORT: t('cashbook.statusShort'), OVER: t('cashbook.statusOver') };

  return (
    <ScrollView style={s.screen} contentContainerStyle={{ padding: space.lg }}>
      {error ? (
        <View>
          <Message tone="danger" text={error} />
          <Button title={t('common.retry')} kind="secondary" onPress={() => void load()} />
        </View>
      ) : busy && !summary ? (
        <EmptyState icon="hourglass-outline" title={t('cashbook.loading')} />
      ) : summary ? (
        <>
          <Text style={s.sectionTitle}>{fill(t('cashbook.todayTitle'), { date: summary.date })}</Text>
          <View style={[s.group, { marginBottom: space.lg }]}>
            <Row left={t('cashbook.openingCash')} right={formatRs(summary.openingCash)} />
            <Row left={t('cashbook.drawerCashIn')} right={formatRs(summary.cashIn)} color={colors.ok} />
            <Row left={t('cashbook.drawerCashOut')} right={formatRs(summary.cashOut)} color={colors.danger} />
            <Row left={t('cashbook.expectedCash')} right={formatRs(summary.expectedCash)} bold last />
          </View>

          <Text style={s.sectionTitle}>{t('cashbook.byMethodTitle')}</Text>
          <View style={[s.group, { marginBottom: space.lg }]}>
            {METHODS.map((m, i) => (
              <Row key={m} left={METHOD_LABEL[m] ?? m} right={formatRs(summary.byMethod[m].net)} last={i === METHODS.length - 1} />
            ))}
          </View>

          <Text style={s.sectionTitle}>{t('cashbook.entriesTitle')}</Text>
          <View style={[s.group, { marginBottom: space.lg }]}>
            {!entries?.length ? (
              <Row left={t('cashbook.noEntries')} last />
            ) : (
              entries.map((e, i) => (
                <Row
                  key={e.id}
                  left={`${KIND_LABEL[e.kind] ?? e.kind}${e.category ? ` · ${e.category}` : ''}`}
                  right={`${e.kind === 'CASH_IN' ? '+' : '-'}${formatRs(e.amount)}`}
                  color={e.kind === 'CASH_IN' ? colors.ok : colors.danger}
                  last={i === entries.length - 1}
                />
              ))
            )}
          </View>

          <Text style={s.sectionTitle}>{t('cashbook.expenseTitle')}</Text>
          <View style={[s.group, { marginBottom: space.lg, paddingTop: space.md, paddingBottom: space.md }]}>
            <Field label={t('common.howManyRupeesShort')} value={expAmount} onChangeText={setExpAmount} keyboardType="decimal-pad" />
            <Field label={t('cashbook.expenseCategoryLabel')} value={expCategory} onChangeText={setExpCategory} />
            {expMsg ? <Message tone={expMsg.tone} text={expMsg.text} /> : null}
            <Button title={t('cashbook.saveExpense')} kind="dark" icon="wallet-outline" onPress={() => void addExpense()} />
          </View>

          <Text style={s.sectionTitle}>{t('cashbook.ownerCashTitle')}</Text>
          <View style={[s.group, { marginBottom: space.lg, paddingTop: space.md, paddingBottom: space.md }]}>
            <Field label={t('common.howManyRupeesShort')} value={cashAmount} onChangeText={setCashAmount} keyboardType="decimal-pad" />
            {cashMsg ? <Message tone={cashMsg.tone} text={cashMsg.text} /> : null}
            <View style={{ flexDirection: 'row', gap: space.sm }}>
              <Button title={t('cashbook.cashInButton')} kind="secondary" icon="arrow-down-circle-outline" onPress={() => void addCash('CASH_IN')} style={{ flex: 1 }} />
              <Button title={t('cashbook.cashOutButton')} kind="secondary" icon="arrow-up-circle-outline" onPress={() => void addCash('CASH_OUT')} style={{ flex: 1 }} />
            </View>
          </View>

          <Text style={s.sectionTitle}>{t('cashbook.closeDayTitle')}</Text>
          <View style={[s.group, { marginBottom: space.lg, paddingTop: space.md, paddingBottom: space.md }]}>
            {summary.closing ? (
              <>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: space.sm }}>
                  <Text style={[type.small, { fontSize: 14.5 }]}>{t('cashbook.closedAlready')}</Text>
                  <Pill text={STATUS_LABEL[summary.closing.status]} tone={STATUS_TONE[summary.closing.status]} />
                </View>
                <Row left={t('cashbook.countedCashLabel')} right={formatRs(summary.closing.countedCash)} />
                <Row
                  left="Variance"
                  right={`${summary.closing.variance > 0 ? '+' : ''}${formatRs(summary.closing.variance)}`}
                  color={summary.closing.variance === 0 ? undefined : summary.closing.variance < 0 ? colors.danger : colors.warn}
                  last
                />
                <Text style={[type.small, { marginTop: space.sm }]}>{fill(t('cashbook.closedAt'), { time: when(summary.closing.closedAt) })}</Text>
                {summary.changedSinceClose ? (
                  <View style={{ marginTop: space.sm }}>
                    <Message tone="warn" text={t('cashbook.changedSinceClose')} />
                  </View>
                ) : null}
              </>
            ) : (
              <>
                <Field label={t('cashbook.countedCashLabel')} value={counted} onChangeText={setCounted} keyboardType="decimal-pad" />
                {closeMsg ? <Message tone={closeMsg.tone} text={closeMsg.text} /> : null}
                <Button title={t('cashbook.closeDayButton')} kind="danger" icon="lock-closed-outline" disabled={closing} onPress={confirmClose} />
              </>
            )}
          </View>

          {closings?.length ? (
            <>
              <Text style={s.sectionTitle}>{t('cashbook.recentClosingsTitle')}</Text>
              <View style={[s.group, { marginBottom: space.lg }]}>
                {closings.slice(0, 5).map((c, i) => (
                  <View key={c.id} style={[s.row, i < Math.min(closings.length, 5) - 1 && s.rowLine]}>
                    <View>
                      <Text style={s.rowText}>{c.businessDate}</Text>
                      <Text style={[type.small, { marginTop: 2 }]}>{fill(t('cashbook.closedAt'), { time: when(c.closedAt) })}</Text>
                    </View>
                    <Pill text={STATUS_LABEL[c.status]} tone={STATUS_TONE[c.status]} />
                  </View>
                ))}
              </View>
            </>
          ) : null}
        </>
      ) : null}
    </ScrollView>
  );
}
