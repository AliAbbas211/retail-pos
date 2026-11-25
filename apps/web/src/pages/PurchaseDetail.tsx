import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { formatRs } from '@retail-pos/core';
import type { PaymentMethod, PurchaseForReturn, PurchaseReceipt, PurchaseReturnItem, PurchaseReturnReceipt } from '@retail-pos/sync-client';
import { useApp } from '../lib/app';
import { errorText } from '../lib/errors';
import { fill, useLang } from '../lib/i18n';

const METHODS: Array<{ id: PaymentMethod; label: string }> = [
  { id: 'CASH', label: 'Cash' },
  { id: 'EASYPAISA', label: 'Easypaisa' },
  { id: 'JAZZCASH', label: 'JazzCash' },
  { id: 'BANK_TRANSFER', label: 'Bank' },
  { id: 'CARD', label: 'Card' },
];

const newReturnId = () => `pret-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
const when = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const parseQty = (t: string): number | undefined => {
  const n = Number(t.trim());
  return Number.isFinite(n) && n > 0 ? n : undefined;
};
const parseMoney = (t: string): number | undefined => {
  if (!t.trim()) return 0;
  const n = Math.round(Number(t.trim().replace(/,/g, '')) * 100);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
};

export default function PurchaseDetail() {
  const { core } = useApp();
  const { lang, t } = useLang();
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();

  const [purchase, setPurchase] = useState<PurchaseReceipt>();
  const [returns, setReturns] = useState<PurchaseReturnReceipt[]>();
  const [loadError, setLoadError] = useState('');
  const [showReturn, setShowReturn] = useState(false);
  const [typed, setTyped] = useState<Record<number, string>>({});
  const [refundReceived, setRefundReceived] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('CASH');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ returnNo: string; creditTotal: number; refundReceived: number }>();

  const load = useCallback(async () => {
    if (!core.session.can('purchases.manage')) return;
    setLoadError('');
    try {
      const [p, r] = await Promise.all([core.purchasing.purchase(String(id)), core.purchasing.purchaseReturns(String(id))]);
      setPurchase(p);
      setReturns(r);
    } catch (e) {
      setLoadError(errorText(e, lang));
    }
  }, [core, id, lang]);

  useEffect(() => void load(), [load]);

  const bill: PurchaseForReturn | undefined = useMemo(() => {
    if (!purchase || !returns) return undefined;
    // Rebuild remaining the same way openForReturn does, without a second request.
    const returnedByLine = purchase.lines.map((_l, i) => returns.reduce((sum, r) => sum + r.lines.filter((x) => x.lineNo === i + 1).reduce((s, x) => s + x.quantity, 0), 0));
    return { purchase, earlier: returns, remaining: purchase.lines.map((l, i) => l.quantity - (returnedByLine[i] ?? 0)) };
  }, [purchase, returns]);

  const items: PurchaseReturnItem[] = (bill?.purchase.lines ?? [])
    .map((_l, i) => ({ lineNo: i + 1, quantity: parseQty(typed[i + 1] ?? '') ?? 0 }))
    .filter((it) => it.quantity > 0);
  const refundPaisa = parseMoney(refundReceived);

  const preview = useMemo(() => {
    if (!bill || items.length === 0) return undefined;
    try {
      return core.purchasing.previewReturn(bill, items);
    } catch {
      return undefined;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bill, typed, core]);

  async function submitReturn() {
    if (!bill || !preview || refundPaisa === undefined) return;
    setBusy(true);
    setError('');
    try {
      const made = await core.purchasing.submitReturn(String(id), bill, {
        clientId: newReturnId(),
        items,
        ...(refundPaisa > 0 && { refundReceived: refundPaisa, refundMethod: method }),
        ...(reason.trim() && { reason: reason.trim() }),
      });
      setDone({ returnNo: made.returnNo, creditTotal: made.creditTotal, refundReceived: made.refundReceived });
      setShowReturn(false);
      setTyped({});
      setRefundReceived('');
      setReason('');
      await load();
    } catch (e) {
      setError(errorText(e, lang));
    } finally {
      setBusy(false);
    }
  }

  if (!core.session.can('purchases.manage')) {
    return <div className="msg msg-danger">{t('purchaseDetail.permission')}</div>;
  }
  if (loadError) return <div className="msg msg-danger">{loadError}</div>;
  if (!purchase || !returns || !bill) return <div className="empty">{t('purchaseDetail.loading')}</div>;

  const anythingLeft = bill.remaining.some((r) => r > 0);

  return (
    <div>
      <button className="btn btn-secondary" style={{ marginBottom: 16 }} onClick={() => navigate(-1)}>{t('common.back')}</button>
      <h1 className="page-title">{fill(t('purchaseDetail.title'), { no: purchase.purchaseNo })}</h1>

      <div className="card">
        <h2>{t('common.items')}</h2>
        {purchase.lines.map((l, i) => (
          <div className="row" key={l.productId}>
            <span>{l.name} · {l.quantity} × {formatRs(l.unitCost)}</span>
            <span className="amt">{formatRs(l.net)}</span>
          </div>
        ))}
      </div>

      <div className="card">
        <h2>{t('common.accountTitle')}</h2>
        <div className="row"><span>{t('common.subtotal')}</span><span className="amt">{formatRs(purchase.subtotal)}</span></div>
        {purchase.discount > 0 ? <div className="row"><span>{t('common.discount')}</span><span className="amt">-{formatRs(purchase.discount)}</span></div> : null}
        <div className="row"><span>{t('common.total')}</span><span className="amt">{formatRs(purchase.total)}</span></div>
        {purchase.paid > 0 ? <div className="row"><span>{t('common.paidNow')}</span><span className="amt">{formatRs(purchase.paid)}</span></div> : null}
        <div className="row"><span>{t('newPurchase.supplierOwed')}</span><span className="amt">{formatRs(purchase.credit)}</span></div>
      </div>

      <div className="card">
        <h2>{t('purchaseDetail.returnsTitle')}</h2>
        {returns.length === 0 ? (
          <div className="empty">{t('purchaseDetail.noReturns')}</div>
        ) : (
          returns.map((r) => (
            <div className="row" key={r.id}>
              <span>{r.returnNo} · {when(r.createdAt)}</span>
              <span className="amt" style={{ color: 'var(--ok)' }}>{formatRs(r.creditTotal)}</span>
            </div>
          ))
        )}
      </div>

      {done ? (
        <div className="msg msg-ok">
          {fill(t('purchaseDetail.doneMsg'), { no: done.returnNo, amt: formatRs(done.creditTotal) })}
          {done.refundReceived > 0 ? fill(t('purchaseDetail.doneCash'), { amt: formatRs(done.refundReceived) }) : ''}.
        </div>
      ) : null}

      {anythingLeft && !showReturn ? (
        <button className="btn btn-secondary" onClick={() => setShowReturn(true)}>{t('purchaseDetail.startReturn')}</button>
      ) : null}

      {anythingLeft && showReturn ? (
        <div className="card">
          <h2>{t('purchaseDetail.howMuchTitle')}</h2>
          {purchase.lines.map((l, i) => {
            const max = bill.remaining[i] ?? 0;
            if (max <= 0) return null;
            return (
              <div className="row" key={l.productId}>
                <span>{l.name} <span style={{ color: 'var(--muted)', fontSize: 13 }}>{fill(t('purchaseDetail.maxHint'), { max })}</span></span>
                <input
                  value={typed[i + 1] ?? ''}
                  onChange={(e) => setTyped((p) => ({ ...p, [i + 1]: e.target.value }))}
                  placeholder="0"
                  style={{ width: 90 }}
                />
              </div>
            );
          })}

          {items.length > 0 ? (
            <>
              <div className="field" style={{ marginTop: 12 }}>
                <label>{t('purchaseDetail.cashBackLabel')}</label>
                <input value={refundReceived} onChange={(e) => setRefundReceived(e.target.value)} placeholder="0" style={{ width: 160 }} />
              </div>
              {refundPaisa && refundPaisa > 0 ? (
                <div style={{ marginBottom: 10 }}>
                  {METHODS.map((m) => (
                    <span key={m.id} className={`chip ${method === m.id ? 'active' : ''}`} onClick={() => setMethod(m.id)}>{m.label}</span>
                  ))}
                </div>
              ) : null}
              <div className="field"><label>{t('purchaseDetail.reasonLabel')}</label><input value={reason} onChange={(e) => setReason(e.target.value)} style={{ width: '100%' }} /></div>
            </>
          ) : null}

          {preview ? (
            <div className="row"><span>{t('purchaseDetail.creditLabel')}</span><span className="amt">{formatRs(preview.creditTotal)}</span></div>
          ) : null}

          {error ? <div className="msg msg-danger">{error}</div> : null}
          <div style={{ display: 'flex', gap: 10, marginTop: 10 }}>
            <button className="btn btn-primary" disabled={busy || !preview} onClick={submitReturn}>
              {busy ? t('common.wait') : preview ? `${t('purchaseDetail.submitReturn')}  ${formatRs(preview.creditTotal)}` : t('purchaseDetail.submitReturn')}
            </button>
            <button className="btn btn-secondary" onClick={() => setShowReturn(false)}>{t('common.cancel')}</button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
