import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { formatRs, isLooseUnit } from '@retail-pos/core';
import type { PaymentMethod, ProductSnapshot, PurchaseLineInput } from '@retail-pos/sync-client';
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

const newPurchaseId = () => `pur-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
const parseMoney = (t: string): number | undefined => {
  if (!t.trim()) return undefined;
  const n = Math.round(Number(t.trim().replace(/,/g, '')) * 100);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
};
const parseQty = (t: string): number | undefined => {
  const n = Number(t.trim());
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

interface Line {
  productId: string;
  name: string;
  unit: string;
  qty: string;
  cost: string;
}

export default function NewPurchase() {
  const { core } = useApp();
  const { lang, t } = useLang();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const supplierId = params.get('supplierId') ?? '';
  const supplierName = params.get('supplierName') ?? '';

  const [search, setSearch] = useState('');
  const [results, setResults] = useState<ProductSnapshot[]>([]);
  const [lines, setLines] = useState<Line[]>([]);
  const [discount, setDiscount] = useState('');
  const [paid, setPaid] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('CASH');
  const [invoiceNo, setInvoiceNo] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ purchaseNo: string; total: number; paid: number; credit: number }>();
  const clientId = useRef(newPurchaseId());

  useEffect(() => {
    const q = search.trim();
    if (!q) return setResults([]);
    const t = setTimeout(() => {
      void core.transport.request('GET', `/products?search=${encodeURIComponent(q)}`).then((r) => setResults((r as ProductSnapshot[]).slice(0, 8)));
    }, 250);
    return () => clearTimeout(t);
  }, [search, core]);

  function addLine(p: ProductSnapshot) {
    if (lines.some((l) => l.productId === p.id)) return;
    setLines((ls) => [...ls, { productId: p.id, name: p.name, unit: p.unit, qty: '1', cost: String((p.costPrice ?? 0) / 100) }]);
    setSearch('');
    setResults([]);
  }
  const removeLine = (id: string) => setLines((ls) => ls.filter((l) => l.productId !== id));
  const patchLine = (id: string, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.productId === id ? { ...l, ...patch } : l)));

  const items: PurchaseLineInput[] = lines
    .map((l) => ({ productId: l.productId, quantity: parseQty(l.qty), unitCost: parseMoney(l.cost) }))
    .filter((l): l is PurchaseLineInput => l.quantity !== undefined && l.unitCost !== undefined);
  const linesOk = lines.length > 0 && items.length === lines.length;
  const discountPaisa = discount.trim() ? parseMoney(discount) : 0;
  const paidPaisa = paid.trim() ? parseMoney(paid) : 0;

  const preview = useMemo(() => {
    if (!linesOk || discountPaisa === undefined || paidPaisa === undefined) return undefined;
    try {
      return core.purchasing.preview(items, discountPaisa, paidPaisa);
    } catch {
      return undefined;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [core, linesOk, lines, discountPaisa, paidPaisa]);

  async function save() {
    if (!preview) return;
    setBusy(true);
    setError('');
    try {
      const made = await core.purchasing.createPurchase({
        clientId: clientId.current,
        supplierId,
        items,
        ...(invoiceNo.trim() && { supplierInvoiceNo: invoiceNo.trim() }),
        ...(discountPaisa! > 0 && { discount: discountPaisa }),
        ...(paidPaisa! > 0 && { paid: paidPaisa, paymentMethod: method }),
        ...(note.trim() && { note: note.trim() }),
      });
      clientId.current = newPurchaseId();
      setDone({ purchaseNo: made.purchaseNo, total: made.total, paid: made.paid, credit: made.credit });
    } catch (e) {
      setError(errorText(e, lang));
    } finally {
      setBusy(false);
    }
  }

  if (!core.session.can('purchases.manage')) {
    return <div className="msg msg-danger">{t('newPurchase.permission')}</div>;
  }

  if (done) {
    return (
      <div>
        <h1 className="page-title">{t('newPurchase.recorded')}</h1>
        <div className="card">
          <div className="row"><span>{t('newPurchase.purchaseNumber')}</span><span className="amt">{done.purchaseNo}</span></div>
          <div className="row"><span>{t('common.total')}</span><span className="amt">{formatRs(done.total)}</span></div>
          {done.paid > 0 ? <div className="row"><span>{t('common.paidNow')}</span><span className="amt">{formatRs(done.paid)}</span></div> : null}
          <div className="row"><span>{t('newPurchase.supplierOwed')}</span><span className="amt">{formatRs(done.credit)}</span></div>
        </div>
        <button className="btn btn-secondary" onClick={() => navigate(`/suppliers/${supplierId}`)}>{t('newPurchase.backToSupplier')}</button>
      </div>
    );
  }

  return (
    <div>
      <h1 className="page-title">{supplierName ? fill(t('newPurchase.titleWithSupplier'), { name: supplierName }) : t('newPurchase.titleNew')}</h1>

      <div className="card">
        <h2>{t('common.items')}</h2>
        <input placeholder={t('common.itemSearchPlaceholder')} value={search} onChange={(e) => setSearch(e.target.value)} style={{ width: '100%', marginBottom: 8 }} />
        {results.map((p) => (
          <div key={p.id} className="row" style={{ cursor: 'pointer' }} onClick={() => addLine(p)}>
            <span>{p.name}</span>
            <span className="amt">{formatRs(p.costPrice ?? 0)} {t('newPurchase.each')}</span>
          </div>
        ))}

        {lines.length > 0 ? (
          <table style={{ marginTop: 10 }}>
            <thead><tr><th>{t('common.item')}</th><th>{t('common.quantity')}</th><th>{t('newPurchase.rateEach')}</th><th></th></tr></thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.productId}>
                  <td>{l.name} <span style={{ color: 'var(--muted)', fontSize: 13 }}>({l.unit})</span></td>
                  <td><input value={l.qty} onChange={(e) => patchLine(l.productId, { qty: e.target.value })} style={{ width: 90 }} /></td>
                  <td><input value={l.cost} onChange={(e) => patchLine(l.productId, { cost: e.target.value })} style={{ width: 110 }} /></td>
                  <td><button className="btn btn-danger" onClick={() => removeLine(l.productId)}>{t('common.remove')}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <div className="empty">{t('newPurchase.addItemsHint')}</div>
        )}
      </div>

      {lines.length > 0 ? (
        <>
          <div className="card">
            <h2>{t('newPurchase.discountPaymentTitle')}</h2>
            <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
              <div className="field"><label>{t('newPurchase.billDiscount')}</label><input value={discount} onChange={(e) => setDiscount(e.target.value)} placeholder="0" style={{ width: 160 }} /></div>
              <div className="field"><label>{t('newPurchase.paidNowOptional')}</label><input value={paid} onChange={(e) => setPaid(e.target.value)} placeholder="0" style={{ width: 160 }} /></div>
              <div className="field"><label>{t('newPurchase.invoiceNoOptional')}</label><input value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} style={{ width: 200 }} /></div>
            </div>
            {paid.trim() ? (
              <div style={{ marginBottom: 10 }}>
                {METHODS.map((m) => (
                  <span key={m.id} className={`chip ${method === m.id ? 'active' : ''}`} onClick={() => setMethod(m.id)}>{m.label}</span>
                ))}
              </div>
            ) : null}
            <div className="field"><label>{t('common.noteOptional')}</label><input value={note} onChange={(e) => setNote(e.target.value)} style={{ width: '100%' }} /></div>
          </div>

          {preview ? (
            <div className="card">
              <h2>{t('common.accountTitle')}</h2>
              <div className="row"><span>{t('common.subtotal')}</span><span className="amt">{formatRs(preview.subtotal)}</span></div>
              {preview.discount > 0 ? <div className="row"><span>{t('common.discount')}</span><span className="amt">-{formatRs(preview.discount)}</span></div> : null}
              <div className="row"><span>{t('common.total')}</span><span className="amt">{formatRs(preview.total)}</span></div>
              {preview.paid > 0 ? <div className="row"><span>{t('common.paidNow')}</span><span className="amt">{formatRs(preview.paid)}</span></div> : null}
              <div className="row"><span>{t('newPurchase.supplierWillOwe')}</span><span className="amt">{formatRs(preview.credit)}</span></div>
            </div>
          ) : null}
        </>
      ) : null}

      {error ? <div className="msg msg-danger">{error}</div> : null}
      <button className="btn btn-primary" disabled={busy || !preview} onClick={save}>
        {busy ? t('common.wait') : preview ? `${t('newPurchase.submit')}  ${formatRs(preview.total)}` : t('newPurchase.submit')}
      </button>
    </div>
  );
}
