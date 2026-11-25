import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { formatRs } from '@retail-pos/core';
import { parseRupees } from '@retail-pos/pos-kit';
import type { CustomerLedgerEntry, CustomerSnapshot, PaymentMethod } from '@retail-pos/sync-client';
import { useApp } from '../lib/app';
import { errorText } from '../lib/errors';
import { fill, useLang } from '../lib/i18n';

const METHODS: readonly PaymentMethod[] = ['CASH', 'EASYPAISA', 'JAZZCASH', 'BANK_TRANSFER', 'CARD'];
const METHOD_LABEL: Record<PaymentMethod, string> = { CASH: 'Cash', EASYPAISA: 'Easypaisa', JAZZCASH: 'JazzCash', BANK_TRANSFER: 'Bank', CARD: 'Card' };
const when = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const newClientId = () => `pay-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** Customer list: search, see who owes what. Lives behind the same permission as taking a sale, since any cashier may need to look someone up. */
export function Customers() {
  const { core } = useApp();
  const { lang, t } = useLang();
  const navigate = useNavigate();
  const [text, setText] = useState('');
  const [customers, setCustomers] = useState<CustomerSnapshot[]>();
  const [error, setError] = useState('');

  const load = useCallback(
    async (search: string) => {
      if (!core.session.can('sales.create')) return;
      setError('');
      try {
        const path = search.trim() ? `/customers?search=${encodeURIComponent(search.trim())}` : '/customers';
        setCustomers((await core.transport.request('GET', path)) as CustomerSnapshot[]);
      } catch (e) {
        setCustomers(undefined);
        setError(errorText(e, lang));
      }
    },
    [core, lang],
  );

  useEffect(() => {
    const timer = setTimeout(() => void load(text), text ? 300 : 0);
    return () => clearTimeout(timer);
  }, [text, load]);

  if (!core.session.can('sales.create')) {
    return <div className="msg msg-danger">{t('customers.permission')}</div>;
  }

  return (
    <div>
      <h1 className="page-title">{t('nav.customers')}</h1>
      <div className="search-row">
        <input placeholder={t('customers.searchPlaceholder')} value={text} onChange={(e) => setText(e.target.value)} />
      </div>
      {error ? <div className="msg msg-danger">{error}</div> : null}
      <div className="card" style={{ padding: 0 }}>
        <table>
          <thead>
            <tr><th>{t('common.name')}</th><th>{t('common.phone')}</th><th style={{ textAlign: 'right' }}>{t('customers.udhaarBalance')}</th></tr>
          </thead>
          <tbody>
            {(customers ?? []).map((c) => (
              <tr key={c.id} style={{ cursor: 'pointer' }} onClick={() => navigate(`/customers/${c.id}`)}>
                <td>{c.name}</td>
                <td>{c.phone}</td>
                <td style={{ textAlign: 'right' }}>
                  <span className="amt" style={{ color: c.udhaarBalance > 0 ? 'var(--danger)' : 'var(--ok)' }}>{formatRs(c.udhaarBalance)}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {customers && customers.length === 0 ? <div className="empty">{text ? t('customers.noneFound') : t('customers.noneYet')}</div> : null}
      </div>
    </div>
  );
}

/** One customer: balance, take a payment against udhaar, and the full statement from the server. */
export function CustomerDetail() {
  const { core } = useApp();
  const { lang, t } = useLang();
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();

  const LABEL: Record<CustomerLedgerEntry['type'], string> = {
    SALE: t('customerDetail.ledger.SALE'),
    PAYMENT: t('customerDetail.ledger.PAYMENT'),
    RETURN: t('customerDetail.ledger.RETURN'),
  };

  const [customer, setCustomer] = useState<CustomerSnapshot>();
  const [ledger, setLedger] = useState<CustomerLedgerEntry[]>();
  const [loadError, setLoadError] = useState('');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('CASH');
  const [message, setMessage] = useState<{ ok: boolean; text: string }>();
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!core.session.can('sales.create')) return;
    setLoadError('');
    try {
      const [c, l] = await Promise.all([
        core.transport.request('GET', `/customers/${encodeURIComponent(String(id))}`) as Promise<CustomerSnapshot>,
        core.customers.ledger(String(id)),
      ]);
      setCustomer(c);
      setLedger(l.slice().reverse());
    } catch (e) {
      setLoadError(errorText(e, lang));
    }
  }, [core, id, lang]);

  useEffect(() => void load(), [load]);

  if (!core.session.can('sales.create')) {
    return <div className="msg msg-danger">{t('customers.permission')}</div>;
  }

  async function pay() {
    const paisa = parseRupees(amount);
    if (!paisa || paisa <= 0) return setMessage({ ok: false, text: t('common.amountInvalid') });
    setBusy(true);
    setMessage(undefined);
    try {
      await core.transport.request('POST', `/customers/${encodeURIComponent(String(id))}/payments`, { clientId: newClientId(), amount: paisa, method });
      setAmount('');
      setMessage({ ok: true, text: fill(t('customerDetail.paymentDone'), { amt: formatRs(paisa) }) });
      await load();
    } catch (e) {
      setMessage({ ok: false, text: errorText(e, lang) });
    } finally {
      setBusy(false);
    }
  }

  if (loadError) return <div className="msg msg-danger">{loadError}</div>;
  if (!customer) return <div className="empty">{t('customerDetail.loading')}</div>;

  return (
    <div>
      <button className="btn btn-secondary" style={{ marginBottom: 16 }} onClick={() => navigate('/customers')}>{t('customerDetail.backToCustomers')}</button>
      <h1 className="page-title">{customer.name}</h1>

      <div className="stat-row" style={{ marginBottom: 20 }}>
        <div className="stat">
          <div className="label">{t('customers.udhaarBalance')}</div>
          <div className="value" style={{ color: customer.udhaarBalance > 0 ? 'var(--danger)' : 'var(--ok)' }}>{formatRs(customer.udhaarBalance)}</div>
        </div>
        <div className="stat">
          <div className="label">{t('common.phone')}</div>
          <div className="value" style={{ fontSize: 17 }}>{customer.phone}</div>
        </div>
        {customer.creditLimit !== undefined ? (
          <div className="stat">
            <div className="label">{t('customerDetail.creditLimitLabel')}</div>
            <div className="value" style={{ fontSize: 17 }}>{formatRs(customer.creditLimit)}</div>
          </div>
        ) : null}
      </div>

      {customer.udhaarBalance > 0 ? (
        <div className="card">
          <h2>{t('customerDetail.paySectionTitle')}</h2>
          <div style={{ marginBottom: 10 }}>
            {METHODS.map((m) => (
              <span key={m} className={`chip ${method === m ? 'active' : ''}`} onClick={() => setMethod(m)}>{METHOD_LABEL[m]}</span>
            ))}
          </div>
          <div className="field"><input placeholder={t('customerDetail.amountPlaceholder')} value={amount} onChange={(e) => setAmount(e.target.value)} style={{ width: 220 }} /></div>
          {message ? <div className={`msg ${message.ok ? 'msg-ok' : 'msg-danger'}`}>{message.text}</div> : null}
          <button className="btn btn-primary" disabled={busy} onClick={() => void pay()}>{busy ? t('common.wait') : t('customerDetail.savePayment')}</button>
        </div>
      ) : null}

      <div className="card">
        <h2>{t('customerDetail.statementTitle')}</h2>
        {!ledger || ledger.length === 0 ? (
          <div className="empty">{t('common.nothingYet')}</div>
        ) : (
          ledger.map((e) => (
            <div className="row" key={e.id}>
              <span>{LABEL[e.type]} · {when(e.createdAt)}</span>
              <span className="amt" style={{ color: e.amount >= 0 ? 'var(--danger)' : 'var(--ok)' }}>{e.amount >= 0 ? '+' : '-'}{formatRs(Math.abs(e.amount))}</span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
