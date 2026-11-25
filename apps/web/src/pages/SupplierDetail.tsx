import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { formatRs } from '@retail-pos/core';
import type { PaymentMethod, SupplierLedgerEntry, SupplierView } from '@retail-pos/sync-client';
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

const when = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

export default function SupplierDetail() {
  const { core } = useApp();
  const { lang, t } = useLang();
  const LABEL: Record<SupplierLedgerEntry['type'], string> = {
    PURCHASE: t('supplierDetail.ledger.PURCHASE'),
    PAYMENT: t('supplierDetail.ledger.PAYMENT'),
    RETURN: t('supplierDetail.ledger.RETURN'),
    REFUND: t('supplierDetail.ledger.REFUND'),
  };
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();

  const [supplier, setSupplier] = useState<SupplierView>();
  const [ledger, setLedger] = useState<SupplierLedgerEntry[]>();
  const [loadError, setLoadError] = useState('');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('CASH');
  const [message, setMessage] = useState<{ ok: boolean; text: string }>();
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!core.session.can('purchases.manage')) return;
    setLoadError('');
    try {
      const [s, l] = await Promise.all([core.purchasing.supplier(String(id)), core.purchasing.ledger(String(id))]);
      setSupplier(s);
      setLedger(l.slice().reverse());
    } catch (e) {
      setLoadError(errorText(e, lang));
    }
  }, [core, id, lang]);

  useEffect(() => void load(), [load]);

  async function pay() {
    const paisa = Math.round(Number(amount.trim().replace(/,/g, '')) * 100);
    if (!amount.trim() || !Number.isFinite(paisa) || paisa <= 0) return setMessage({ ok: false, text: t('common.amountInvalid') });
    setBusy(true);
    setMessage(undefined);
    try {
      await core.purchasing.pay(String(id), { amount: paisa, method });
      setAmount('');
      setMessage({ ok: true, text: fill(t('supplierDetail.paymentDone'), { amt: formatRs(paisa) }) });
      await load();
    } catch (e) {
      setMessage({ ok: false, text: errorText(e, lang) });
    } finally {
      setBusy(false);
    }
  }

  if (!core.session.can('purchases.manage')) {
    return <div className="msg msg-danger">{t('supplierDetail.permission')}</div>;
  }
  if (loadError) return <div className="msg msg-danger">{loadError}</div>;
  if (!supplier) return <div className="empty">{t('supplierDetail.loading')}</div>;

  return (
    <div>
      <button className="btn btn-secondary" style={{ marginBottom: 16 }} onClick={() => navigate('/suppliers')}>{t('supplierDetail.backToSuppliers')}</button>
      <h1 className="page-title">{supplier.name}</h1>

      <div className="stat-row" style={{ marginBottom: 20 }}>
        <div className="stat">
          <div className="label">{t('suppliers.payable')}</div>
          <div className="value" style={{ color: supplier.payable > 0 ? 'var(--danger)' : 'var(--ok)' }}>{formatRs(supplier.payable)}</div>
        </div>
        {supplier.phone ? (
          <div className="stat">
            <div className="label">{t('common.phone')}</div>
            <div className="value" style={{ fontSize: 17 }}>{supplier.phone}</div>
          </div>
        ) : null}
      </div>

      <div style={{ marginBottom: 20 }}>
        <Link to={`/purchases/new?supplierId=${supplier.id}&supplierName=${encodeURIComponent(supplier.name)}`} className="btn btn-dark">{t('supplierDetail.newPurchase')}</Link>
      </div>

      {supplier.payable > 0 ? (
        <div className="card">
          <h2>{t('supplierDetail.payTitle')}</h2>
          <div style={{ marginBottom: 10 }}>
            {METHODS.map((m) => (
              <span key={m.id} className={`chip ${method === m.id ? 'active' : ''}`} onClick={() => setMethod(m.id)}>{m.label}</span>
            ))}
          </div>
          <div className="field"><input placeholder={t('supplierDetail.amountPlaceholder')} value={amount} onChange={(e) => setAmount(e.target.value)} style={{ width: 220 }} /></div>
          {message ? <div className={`msg ${message.ok ? 'msg-ok' : 'msg-danger'}`}>{message.text}</div> : null}
          <button className="btn btn-primary" disabled={busy} onClick={pay}>{busy ? t('common.wait') : t('supplierDetail.savePayment')}</button>
        </div>
      ) : null}

      <div className="card">
        <h2>{t('supplierDetail.statementTitle')}</h2>
        {!ledger || ledger.length === 0 ? (
          <div className="empty">{t('common.nothingYet')}</div>
        ) : (
          ledger.map((e) => (
            <div
              className="row"
              key={e.id}
              style={e.purchaseId ? { cursor: 'pointer' } : undefined}
              onClick={e.purchaseId ? () => navigate(`/purchases/${e.purchaseId}`) : undefined}
            >
              <span>{LABEL[e.type]} · {when(e.createdAt)}</span>
              <span className="amt" style={{ color: e.amount >= 0 ? 'var(--danger)' : 'var(--ok)' }}>{e.amount >= 0 ? '+' : '-'}{formatRs(Math.abs(e.amount))}</span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
