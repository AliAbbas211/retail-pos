import { useCallback, useEffect, useRef, useState } from 'react';
import { formatRs, type CashMethod } from '@retail-pos/core';
import { parseRupees } from '@retail-pos/pos-kit';
import type { CashClosingRecord, CashDaySummaryView, CashEntry } from '@retail-pos/sync-client';
import { useApp } from '../lib/app';
import { errorText } from '../lib/errors';
import { fill, useLang } from '../lib/i18n';

/** Shop day (UTC+5), mirrors packages/core/src/reports.ts's OFFSET_MINUTES — same "aaj" as the phone and the dashboard. */
const todayShopDate = () => new Date(Date.now() + 300 * 60_000).toISOString().slice(0, 10);
const newClientId = () => `cash-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

const when = (iso: string) => {
  const d = new Date(iso);
  return `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
};

const METHODS: readonly CashMethod[] = ['CASH', 'CARD', 'EASYPAISA', 'JAZZCASH', 'BANK_TRANSFER'];
const METHOD_LABEL: Record<CashMethod, string> = { CASH: 'Cash', CARD: 'Card', EASYPAISA: 'Easypaisa', JAZZCASH: 'JazzCash', BANK_TRANSFER: 'Bank transfer' };
const STATUS_PILL: Record<CashClosingRecord['status'], string> = { BALANCED: 'pill-ok', SHORT: 'pill-danger', OVER: 'pill-warn' };

export default function Cashbook() {
  const { core } = useApp();
  const { lang, t } = useLang();
  const today = todayShopDate();

  const KIND_LABEL: Record<CashEntry['kind'], string> = {
    EXPENSE: t('cashbook.kindExpense'),
    CASH_IN: t('cashbook.kindCashIn'),
    CASH_OUT: t('cashbook.kindCashOut'),
  };
  const STATUS_LABEL: Record<CashClosingRecord['status'], string> = {
    BALANCED: t('cashbook.statusBalanced'),
    SHORT: t('cashbook.statusShort'),
    OVER: t('cashbook.statusOver'),
  };

  const [summary, setSummary] = useState<CashDaySummaryView>();
  const [entries, setEntries] = useState<CashEntry[]>();
  const [closings, setClosings] = useState<CashClosingRecord[]>();
  const [loadError, setLoadError] = useState('');
  const [loading, setLoading] = useState(true);

  const [expAmount, setExpAmount] = useState('');
  const [expCategory, setExpCategory] = useState('');
  const [expMsg, setExpMsg] = useState<{ ok: boolean; text: string }>();
  const expId = useRef(newClientId());

  const [cashAmount, setCashAmount] = useState('');
  const [cashMsg, setCashMsg] = useState<{ ok: boolean; text: string }>();
  const cashId = useRef(newClientId());

  const [counted, setCounted] = useState('');
  const [closeMsg, setCloseMsg] = useState<{ ok: boolean; text: string }>();
  const [closing, setClosing] = useState(false);
  const closeId = useRef(newClientId());

  const load = useCallback(async () => {
    if (!core.session.can('cashbook.manage')) return;
    setLoading(true);
    setLoadError('');
    try {
      const [s, e, c] = await Promise.all([core.cashbook.summary(today), core.cashbook.entries(today), core.cashbook.closings()]);
      setSummary(s);
      setEntries(e.slice().reverse());
      setClosings(c);
    } catch (err) {
      setSummary(undefined);
      setLoadError(errorText(err, lang));
    } finally {
      setLoading(false);
    }
  }, [core, lang, today]);

  useEffect(() => void load(), [load]);

  if (!core.session.can('cashbook.manage')) {
    return <div className="msg msg-danger">{t('cashbook.permission')}</div>;
  }

  async function addExpense() {
    const paisa = parseRupees(expAmount);
    if (!paisa || paisa <= 0) return setExpMsg({ ok: false, text: t('common.amountInvalid') });
    try {
      await core.transport.request('POST', '/cashbook/entries', {
        clientId: expId.current,
        kind: 'EXPENSE',
        amount: paisa,
        ...(expCategory.trim() && { category: expCategory.trim() }),
      });
      expId.current = newClientId();
      setExpAmount('');
      setExpCategory('');
      setExpMsg({ ok: true, text: t('cashbook.expenseSaved') });
      void load();
    } catch (e) {
      setExpMsg({ ok: false, text: errorText(e, lang) });
    }
  }

  async function addCash(kind: 'CASH_IN' | 'CASH_OUT') {
    const paisa = parseRupees(cashAmount);
    if (!paisa || paisa <= 0) return setCashMsg({ ok: false, text: t('common.amountInvalid') });
    try {
      await core.cashbook.addEntry({ clientId: cashId.current, kind, amount: paisa });
      cashId.current = newClientId();
      setCashAmount('');
      setCashMsg({ ok: true, text: kind === 'CASH_IN' ? t('cashbook.cashInSaved') : t('cashbook.cashOutSaved') });
      void load();
    } catch (e) {
      setCashMsg({ ok: false, text: errorText(e, lang) });
    }
  }

  async function confirmClose() {
    const paisa = parseRupees(counted);
    if (paisa === undefined) return setCloseMsg({ ok: false, text: t('common.amountInvalid') });
    const text = fill(t('cashbook.closeConfirm'), { expected: summary ? formatRs(summary.expectedCash) : '' });
    if (!window.confirm(text)) return;
    setClosing(true);
    setCloseMsg(undefined);
    try {
      await core.cashbook.close({ clientId: closeId.current, countedCash: paisa });
      closeId.current = newClientId();
      setCounted('');
      void load();
    } catch (e) {
      setCloseMsg({ ok: false, text: errorText(e, lang) });
    } finally {
      setClosing(false);
    }
  }

  return (
    <div>
      <h1 className="page-title">{t('nav.cashbook')}</h1>

      {loadError ? (
        <div>
          <div className="msg msg-danger">{loadError}</div>
          <button className="btn btn-secondary" onClick={() => void load()}>{t('common.retry')}</button>
        </div>
      ) : loading && !summary ? (
        <div className="empty">{t('cashbook.loading')}</div>
      ) : summary ? (
        <>
          <h2 style={{ fontSize: 15, margin: '0 0 10px' }}>{fill(t('cashbook.todayTitle'), { date: summary.date })}</h2>

          <div className="stat-row" style={{ marginBottom: 20 }}>
            <div className="stat">
              <div className="label">{t('cashbook.openingCash')}</div>
              <div className="value">{formatRs(summary.openingCash)}</div>
            </div>
            <div className="stat">
              <div className="label">{t('cashbook.drawerCashIn')}</div>
              <div className="value" style={{ color: 'var(--ok)' }}>{formatRs(summary.cashIn)}</div>
            </div>
            <div className="stat">
              <div className="label">{t('cashbook.drawerCashOut')}</div>
              <div className="value" style={{ color: 'var(--danger)' }}>{formatRs(summary.cashOut)}</div>
            </div>
            <div className="stat">
              <div className="label">{t('cashbook.expectedCash')}</div>
              <div className="value">{formatRs(summary.expectedCash)}</div>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap' }}>
            <div className="card" style={{ flex: 1, minWidth: 260 }}>
              <h2>{t('cashbook.byMethodTitle')}</h2>
              {METHODS.map((m) => (
                <div className="row" key={m}><span>{METHOD_LABEL[m]}</span><span className="amt">{formatRs(summary.byMethod[m].net)}</span></div>
              ))}
            </div>

            <div className="card" style={{ flex: 1, minWidth: 260 }}>
              <h2>{t('cashbook.entriesTitle')}</h2>
              {!entries?.length ? (
                <div className="empty" style={{ padding: '10px 0' }}>{t('cashbook.noEntries')}</div>
              ) : (
                entries.map((e) => (
                  <div className="row" key={e.id}>
                    <span>{KIND_LABEL[e.kind] ?? e.kind}{e.category ? ` · ${e.category}` : ''}</span>
                    <span className="amt" style={{ color: e.kind === 'CASH_IN' ? 'var(--ok)' : 'var(--danger)' }}>
                      {e.kind === 'CASH_IN' ? '+' : '-'}{formatRs(e.amount)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>

          <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap', marginTop: 20 }}>
            <div className="card" style={{ flex: 1, minWidth: 260 }}>
              <h2>{t('cashbook.expenseTitle')}</h2>
              <div className="field"><input placeholder={t('cashbook.amountPlaceholder')} value={expAmount} onChange={(e) => setExpAmount(e.target.value)} style={{ width: '100%' }} /></div>
              <div className="field"><input placeholder={t('cashbook.expenseCategoryLabel')} value={expCategory} onChange={(e) => setExpCategory(e.target.value)} style={{ width: '100%' }} /></div>
              {expMsg ? <div className={`msg ${expMsg.ok ? 'msg-ok' : 'msg-danger'}`}>{expMsg.text}</div> : null}
              <button className="btn btn-dark" onClick={() => void addExpense()}>{t('cashbook.saveExpense')}</button>
            </div>

            <div className="card" style={{ flex: 1, minWidth: 260 }}>
              <h2>{t('cashbook.ownerCashTitle')}</h2>
              <div className="field"><input placeholder={t('cashbook.amountPlaceholder')} value={cashAmount} onChange={(e) => setCashAmount(e.target.value)} style={{ width: '100%' }} /></div>
              {cashMsg ? <div className={`msg ${cashMsg.ok ? 'msg-ok' : 'msg-danger'}`}>{cashMsg.text}</div> : null}
              <div style={{ display: 'flex', gap: 10 }}>
                <button className="btn btn-secondary" style={{ flex: 1 }} onClick={() => void addCash('CASH_IN')}>{t('cashbook.cashInButton')}</button>
                <button className="btn btn-secondary" style={{ flex: 1 }} onClick={() => void addCash('CASH_OUT')}>{t('cashbook.cashOutButton')}</button>
              </div>
            </div>
          </div>

          <div className="card" style={{ marginTop: 20 }}>
            <h2>{t('cashbook.closeDayTitle')}</h2>
            {summary.closing ? (
              <>
                <div className="row">
                  <span>{t('cashbook.closedAlready')}</span>
                  <span className={`pill ${STATUS_PILL[summary.closing.status]}`}>{STATUS_LABEL[summary.closing.status]}</span>
                </div>
                <div className="row"><span>{t('cashbook.countedCashLabel')}</span><span className="amt">{formatRs(summary.closing.countedCash)}</span></div>
                <div className="row">
                  <span>Variance</span>
                  <span className="amt" style={{ color: summary.closing.variance === 0 ? undefined : summary.closing.variance < 0 ? 'var(--danger)' : '#8a6400' }}>
                    {summary.closing.variance > 0 ? '+' : ''}{formatRs(summary.closing.variance)}
                  </span>
                </div>
                <div style={{ fontSize: 13, color: 'var(--muted)', marginTop: 6 }}>{fill(t('cashbook.closedAt'), { time: when(summary.closing.closedAt) })}</div>
                {summary.changedSinceClose ? <div className="msg msg-danger" style={{ marginTop: 10 }}>{t('cashbook.changedSinceClose')}</div> : null}
              </>
            ) : (
              <>
                <div className="field"><input placeholder={t('cashbook.countedCashLabel')} value={counted} onChange={(e) => setCounted(e.target.value)} style={{ width: 220 }} /></div>
                {closeMsg ? <div className={`msg ${closeMsg.ok ? 'msg-ok' : 'msg-danger'}`}>{closeMsg.text}</div> : null}
                <button className="btn btn-danger" disabled={closing} onClick={() => void confirmClose()}>{closing ? t('common.wait') : t('cashbook.closeDayButton')}</button>
              </>
            )}
          </div>

          {closings?.length ? (
            <div className="card" style={{ marginTop: 20 }}>
              <h2>{t('cashbook.recentClosingsTitle')}</h2>
              {closings.slice(0, 7).map((c) => (
                <div className="row" key={c.id}>
                  <span>{c.businessDate} · {fill(t('cashbook.closedAt'), { time: when(c.closedAt) })}</span>
                  <span className={`pill ${STATUS_PILL[c.status]}`}>{STATUS_LABEL[c.status]}</span>
                </div>
              ))}
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
