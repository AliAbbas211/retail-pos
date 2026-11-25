import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { formatRs } from '@retail-pos/core';
import { parseReturnQuantity } from '@retail-pos/pos-kit';
import type { BillForReturn, BillSummary, PaymentMethod, ReturnItem } from '@retail-pos/sync-client';
import { useApp } from '../lib/app';
import { errorText } from '../lib/errors';
import { fill, useLang } from '../lib/i18n';

const METHODS: readonly PaymentMethod[] = ['CASH', 'EASYPAISA', 'JAZZCASH', 'BANK_TRANSFER', 'CARD'];
const METHOD_LABEL: Record<PaymentMethod, string> = { CASH: 'Cash', EASYPAISA: 'Easypaisa', JAZZCASH: 'JazzCash', BANK_TRANSFER: 'Bank', CARD: 'Card' };
const when = (iso: string) => {
  const d = new Date(iso);
  return `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
};
const newReturnId = () => `ret-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** Pick the bill goods are coming back from. Owner/manager only (sales.refund); needs the internet. */
export function Returns() {
  const { core } = useApp();
  const { lang, t } = useLang();
  const navigate = useNavigate();
  const [text, setText] = useState('');
  const [bills, setBills] = useState<BillSummary[]>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);

  const load = useCallback(
    async (search: string) => {
      if (!core.session.can('sales.refund')) return;
      setBusy(true);
      setError('');
      try {
        setBills(await core.returns.recentBills({ search }));
      } catch (e) {
        setBills(undefined);
        setError(errorText(e, lang));
      } finally {
        setBusy(false);
      }
    },
    [core, lang],
  );

  useEffect(() => {
    const timer = setTimeout(() => void load(text), text ? 300 : 0);
    return () => clearTimeout(timer);
  }, [text, load]);

  if (!core.session.can('sales.refund')) {
    return <div className="msg msg-danger">{t('returns.permission')}</div>;
  }

  return (
    <div>
      <h1 className="page-title">{t('nav.returns')}</h1>
      <div className="search-row">
        <input placeholder={t('returns.searchPlaceholder')} value={text} onChange={(e) => setText(e.target.value)} />
      </div>
      {error ? <div className="msg msg-danger">{error}</div> : null}
      <div className="card" style={{ padding: 0 }}>
        <table>
          <thead>
            <tr><th>{t('returns.billNo')}</th><th>{t('returns.when')}</th><th style={{ textAlign: 'right' }}>{t('common.total')}</th></tr>
          </thead>
          <tbody>
            {(bills ?? []).map((b) => (
              <tr key={b.id} style={{ cursor: 'pointer' }} onClick={() => navigate(`/returns/${b.id}`)}>
                <td>{b.receiptNo}{b.creditAmount > 0 ? <span className="pill pill-danger" style={{ marginLeft: 8 }}>{t('common.udhaarPill')}</span> : null}</td>
                <td>{when(b.soldAt)} · {b.lines.length} {t('common.items')}</td>
                <td style={{ textAlign: 'right' }} className="amt">{formatRs(b.netTotal)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {bills && bills.length === 0 ? <div className="empty">{busy ? t('returns.loading') : text ? t('returns.noneFound') : t('returns.noneYet')}</div> : null}
      </div>
    </div>
  );
}

/** Take goods back from one bill: pick quantities, see what to hand back, confirm. */
export function ReturnDetail() {
  const { core } = useApp();
  const { lang, t } = useLang();
  const navigate = useNavigate();
  const { saleId } = useParams<{ saleId: string }>();

  const [bill, setBill] = useState<BillForReturn>();
  const [loadError, setLoadError] = useState('');
  const [typed, setTyped] = useState<Record<number, string>>({});
  const [damaged, setDamaged] = useState<Record<number, boolean>>({});
  const [method, setMethod] = useState<PaymentMethod>('CASH');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ returnNo: string; refund: number; credit: number; cash: number }>();

  useEffect(() => {
    if (!core.session.can('sales.refund')) return;
    let alive = true;
    core.returns
      .open(String(saleId))
      .then((b) => alive && setBill(b))
      .catch((e) => alive && setLoadError(errorText(e, lang)));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [core, saleId]);

  const lines = useMemo(
    () =>
      (bill?.sale.lines ?? []).map((l, i) => {
        const max = bill?.remaining[i] ?? 0;
        // The web admin doesn't know each item's unit (loose vs whole), so it allows up to 3 decimals here;
        // the server enforces the real rule and refuses an invalid quantity for that item.
        return { l, lineNo: i + 1, max, parsed: parseReturnQuantity(typed[i + 1] ?? '', { loose: true, max }) };
      }),
    [bill, typed],
  );

  const items: ReturnItem[] = lines
    .filter((x) => 'qty' in x.parsed && x.parsed.qty > 0)
    .map((x) => ({ lineNo: x.lineNo, quantity: (x.parsed as { qty: number }).qty, ...(damaged[x.lineNo] && { restock: false }) }));
  const anyInvalid = lines.some((x) => 'error' in x.parsed);

  const preview = useMemo(() => {
    if (!bill || items.length === 0 || anyInvalid) return undefined;
    try {
      return core.returns.preview(bill, items);
    } catch {
      return undefined;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bill, typed, damaged, anyInvalid, core]);

  if (!core.session.can('sales.refund')) {
    return <div className="msg msg-danger">{t('returns.permission')}</div>;
  }

  async function confirm() {
    if (!bill || !preview) return;
    setBusy(true);
    setError('');
    try {
      const made = await core.returns.submit(bill, { clientId: newReturnId(), items, ...(preview.cashRefund > 0 && { refundMethod: method }), ...(reason.trim() && { reason: reason.trim() }) });
      setDone({ returnNo: made.returnNo, refund: made.refundTotal, credit: made.creditReversed, cash: made.cashRefund });
    } catch (e) {
      setError(errorText(e, lang));
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div>
        <div className="card">
          <h2>{t('returnDetail.doneTitle')}</h2>
          <div style={{ fontSize: 14, color: 'var(--muted)', marginBottom: 10 }}>{fill(t('returnDetail.doneNumber'), { no: done.returnNo })}</div>
          {done.cash > 0 ? <div className="row"><span>{t('returnDetail.refundToCustomer')}</span><span className="amt">{formatRs(done.cash)}</span></div> : null}
          {done.credit > 0 ? <div className="row"><span>{t('returnDetail.creditReduced')}</span><span className="amt">{formatRs(done.credit)}</span></div> : null}
          {done.refund === 0 ? <div className="row"><span>{t('returnDetail.noRefund')}</span><span className="amt">{formatRs(0)}</span></div> : null}
        </div>
        <button className="btn btn-secondary" onClick={() => navigate('/returns')}>{t('returnDetail.anotherBill')}</button>
      </div>
    );
  }

  if (loadError) return <div className="msg msg-danger">{loadError}</div>;
  if (!bill) return <div className="empty">{t('returnDetail.loading')}</div>;

  const allReturned = bill.remaining.every((r) => r <= 0);

  return (
    <div>
      <button className="btn btn-secondary" style={{ marginBottom: 16 }} onClick={() => navigate('/returns')}>{t('returnDetail.backToReturns')}</button>
      <h1 className="page-title">{fill(t('returns.billNoTitle'), { no: bill.sale.receiptNo })}</h1>
      <div style={{ color: 'var(--muted)', marginBottom: 16 }}>
        {t('common.total')} {formatRs(bill.sale.netTotal)}
        {bill.sale.creditAmount > 0 ? fill(t('returnDetail.creditSuffix'), { amt: formatRs(bill.sale.creditAmount) }) : ''}
      </div>

      {allReturned ? <div className="msg msg-danger">{t('returnDetail.allReturned')}</div> : null}

      <div className="card">
        <h2>{t('returnDetail.howMuchTitle')}</h2>
        {lines.map((x) => (
          <div className="row" key={x.lineNo} style={{ alignItems: 'flex-start' }}>
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 600 }}>{x.l.name}</div>
              <div style={{ fontSize: 13, color: 'var(--muted)' }}>
                {x.l.quantity} × {formatRs(x.l.unitPrice)}
                {x.max < x.l.quantity ? ` · ${fill(t('returnDetail.alreadyReturnedSuffix'), { max: x.max })}` : ''}
              </div>
              {'error' in x.parsed ? (
                <div style={{ color: 'var(--danger)', fontSize: 13, marginTop: 4 }}>
                  {x.parsed.error === 'RETURN_TOO_MANY' ? fill(t('returnDetail.onlyNReturnable'), { max: x.max }) : t('returnDetail.validQtyPlease')}
                </div>
              ) : null}
              {'qty' in x.parsed && x.parsed.qty > 0 ? (
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginTop: 6, fontWeight: 400, fontSize: 13 }}>
                  <input type="checkbox" checked={!!damaged[x.lineNo]} onChange={(e) => setDamaged((p) => ({ ...p, [x.lineNo]: e.target.checked }))} style={{ width: 'auto' }} />
                  {t('returnDetail.damagedLabel')}
                </label>
              ) : null}
            </div>
            {x.max > 0 ? (
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <input
                  style={{ width: 90, textAlign: 'right' }}
                  placeholder="0"
                  value={typed[x.lineNo] ?? ''}
                  onChange={(e) => setTyped((p) => ({ ...p, [x.lineNo]: e.target.value }))}
                />
                <button className="btn btn-secondary" onClick={() => setTyped((p) => ({ ...p, [x.lineNo]: String(x.max) }))}>{t('common.all')}</button>
              </div>
            ) : null}
          </div>
        ))}
      </div>

      {preview ? (
        <div className="card">
          <h2>{t('common.accountTitle')}</h2>
          <div className="row"><span>{t('returnDetail.totalRefundLabel')}</span><span className="amt">{formatRs(preview.refundTotal)}</span></div>
          {preview.creditReversed > 0 ? <div className="row"><span>{t('returnDetail.deductedFromCredit')}</span><span className="amt">{formatRs(preview.creditReversed)}</span></div> : null}
          {preview.creditReversed > 0 ? <div className="row"><span>{t('returnDetail.handToGive')}</span><span className="amt">{formatRs(preview.cashRefund)}</span></div> : null}
        </div>
      ) : null}

      {preview && preview.cashRefund > 0 ? (
        <div className="card">
          <h2>{t('returnDetail.howRefunded')}</h2>
          {METHODS.map((m) => (
            <span key={m} className={`chip ${method === m ? 'active' : ''}`} onClick={() => setMethod(m)}>{METHOD_LABEL[m]}</span>
          ))}
        </div>
      ) : null}

      {items.length > 0 ? (
        <div className="card">
          <h2>{t('returnDetail.reasonOptional')}</h2>
          <input placeholder={t('returnDetail.reasonPlaceholder')} value={reason} onChange={(e) => setReason(e.target.value)} style={{ width: '100%' }} />
        </div>
      ) : null}

      {error ? <div className="msg msg-danger">{error}</div> : null}
      <button className="btn btn-primary" disabled={busy || !preview} onClick={() => void confirm()}>
        {busy ? t('common.wait') : preview ? `${t('returnDetail.submitReturn')} · ${formatRs(preview.refundTotal)}` : t('returnDetail.submitReturn')}
      </button>
    </div>
  );
}
