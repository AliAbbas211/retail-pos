import { useMemo, useState, type KeyboardEvent } from 'react';
import { discountExceedsCashierLimit, formatRs, type Discount } from '@retail-pos/core';
import { parseRupees, planPayment, toQuoteInput } from '@retail-pos/pos-kit';
import type { PaymentMethod } from '@retail-pos/sync-client';
import { useApp } from '../lib/app';
import { errorText } from '../lib/errors';
import { useLang } from '../lib/i18n';

const METHODS: Array<{ id: PaymentMethod; label: string }> = [
  { id: 'CASH', label: 'Cash' },
  { id: 'CARD', label: 'Card' },
  { id: 'EASYPAISA', label: 'Easypaisa' },
  { id: 'JAZZCASH', label: 'JazzCash' },
  { id: 'BANK_TRANSFER', label: 'Bank' },
];

export default function Sale() {
  const { core, cart, dispatch, syncNow } = useApp();
  const { lang, t } = useLang();
  const user = core.session.user();
  const canDiscount = core.session.can('discount.give');

  const [search, setSearch] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('CASH');
  const [received, setReceived] = useState('');
  const [discKind, setDiscKind] = useState<'fixed' | 'percent'>('fixed');
  const [discText, setDiscText] = useState('');
  const [customerText, setCustomerText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ total: number } | undefined>();

  const results = useMemo(() => (search.trim() ? core.cache.search(search) : []), [core, search]);

  // A USB/Bluetooth barcode scanner acts like a keyboard: it types the barcode into whatever field has
  // focus, then sends Enter. So Enter here goes straight to cart on an exact barcode match -- the cashier
  // never has to click a result -- and still works as a normal typed search otherwise.
  function onSearchKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key !== 'Enter') return;
    const code = search.trim();
    if (!code) return;
    const hit = core.cache.byBarcode(code) ?? (results.length === 1 ? results[0] : undefined);
    if (hit) {
      dispatch({ type: 'add', productId: hit.id, quantity: 1 });
      setSearch('');
    }
  }

  const billDiscount: Discount | undefined = useMemo(() => {
    if (!canDiscount || !discText.trim()) return undefined;
    if (discKind === 'percent') {
      const v = Number(discText);
      return Number.isFinite(v) && v > 0 ? { type: 'percent', value: v } : undefined;
    }
    const paisa = parseRupees(discText);
    return paisa ? { type: 'fixed', value: paisa } : undefined;
  }, [canDiscount, discText, discKind]);

  const input = useMemo(() => ({ ...toQuoteInput(cart), ...(billDiscount && { billDiscount }) }), [cart, billDiscount]);
  const quote = useMemo(() => {
    try {
      return core.shop.quote(input);
    } catch {
      return undefined;
    }
  }, [core, input]);

  const customer = cart.customerId ? core.cache.customer(cart.customerId) : undefined;
  const customerMatches = useMemo(() => {
    const q = customerText.trim().toLowerCase();
    if (!q) return [];
    return core.cache.customers().filter((c) => c.name.toLowerCase().includes(q) || c.phone.includes(q)).slice(0, 6);
  }, [core, customerText]);

  const net = quote?.netTotal ?? 0;
  const receivedPaisa = received.trim() ? parseRupees(received) : undefined;
  const plan =
    quote && received.trim() && receivedPaisa === undefined
      ? ({ ok: false, error: 'AMOUNT_INVALID' } as const)
      : quote
        ? planPayment({ netTotal: net, method, ...(receivedPaisa !== undefined && { received: receivedPaisa }), customerSelected: !!customer })
        : undefined;

  const isCashier = user?.role === 'CASHIER';
  const maxPercent = user?.maxDiscountPercent ?? 0;
  const overLimit = isCashier && !!billDiscount && discountExceedsCashierLimit(billDiscount, quote?.afterItemDiscount ?? 0, maxPercent);
  const problem = overLimit ? t('sale.discountLimitExceeded') : plan && !plan.ok ? errorText({ code: plan.error }, lang) : '';

  async function complete() {
    if (!quote || !plan || !plan.ok || problem) return;
    setBusy(true);
    setError('');
    try {
      await core.shop.sell({ ...input, ...(customer && { customerId: customer.id }), payments: plan.payments, creditAmount: plan.credit });
      setDone({ total: net });
      dispatch({ type: 'clear' });
      setReceived('');
      setDiscText('');
      void syncNow();
    } catch (e) {
      setError(errorText(e, lang));
    } finally {
      setBusy(false);
    }
  }

  function newSale() {
    setDone(undefined);
  }

  if (done) {
    return (
      <div>
        <h1 className="page-title">{t('nav.sale')}</h1>
        <div className="card" style={{ textAlign: 'center', padding: 40 }}>
          <div className="msg msg-ok" style={{ display: 'inline-block', marginBottom: 16 }}>
            {t('sale.completed')}
          </div>
          <div style={{ fontSize: 36, fontWeight: 800, marginBottom: 20 }}>{formatRs(done.total)}</div>
          <button className="btn btn-primary" onClick={newSale}>{t('sale.newSale')}</button>
        </div>
      </div>
    );
  }

  return (
    <div>
      <h1 className="page-title">{t('nav.sale')}</h1>

      <div className="search-row">
        <input placeholder={t('sale.searchPlaceholder')} value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={onSearchKeyDown} autoFocus />
      </div>
      {results.length > 0 ? (
        <div className="card" style={{ padding: 0, marginBottom: 16 }}>
          {results.map((p) => (
            <div key={p.id} className="row" style={{ cursor: 'pointer' }} onClick={() => { dispatch({ type: 'add', productId: p.id, quantity: 1 }); setSearch(''); }}>
              <span>{p.name}</span>
              <span className="amt">{formatRs(p.salePrice)}</span>
            </div>
          ))}
        </div>
      ) : null}

      <div className="card" style={{ marginBottom: 16 }}>
        <h2>{t('sale.cartTitle')}</h2>
        {cart.lines.length === 0 ? (
          <div className="empty">{t('sale.cartEmpty')}</div>
        ) : (
          quote?.lines.map((l) => (
            <div key={l.productId} className="row">
              <span>{l.name}</span>
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <button className="btn btn-secondary" style={{ padding: '2px 10px' }} onClick={() => dispatch({ type: 'setQuantity', productId: l.productId, quantity: l.quantity - 1 })}>−</button>
                {l.quantity}
                <button className="btn btn-secondary" style={{ padding: '2px 10px' }} onClick={() => dispatch({ type: 'setQuantity', productId: l.productId, quantity: l.quantity + 1 })}>+</button>
                <span className="amt">{formatRs(l.gross - l.discountAmount)}</span>
                <button className="btn btn-danger" style={{ padding: '2px 10px' }} onClick={() => dispatch({ type: 'remove', productId: l.productId })}>{t('common.remove')}</button>
              </span>
            </div>
          ))
        )}
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <h2>{t('common.customer')}</h2>
        {customer ? (
          <div className="row">
            <span>{customer.name} · {customer.phone}</span>
            <button className="btn btn-secondary" onClick={() => dispatch({ type: 'setCustomer', customerId: undefined })}>{t('common.remove')}</button>
          </div>
        ) : (
          <>
            <input placeholder={t('sale.customerSearchPlaceholder')} value={customerText} onChange={(e) => setCustomerText(e.target.value)} style={{ width: '100%', marginBottom: customerMatches.length ? 8 : 0 }} />
            {customerMatches.map((c) => (
              <div key={c.id} className="row" style={{ cursor: 'pointer' }} onClick={() => { dispatch({ type: 'setCustomer', customerId: c.id }); setCustomerText(''); }}>
                <span>{c.name} · {c.phone}</span>
              </div>
            ))}
          </>
        )}
      </div>

      {canDiscount ? (
        <div className="card" style={{ marginBottom: 16 }}>
          <h2>{t('common.discount')}</h2>
          <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
            <span className={`chip ${discKind === 'fixed' ? 'active' : ''}`} onClick={() => setDiscKind('fixed')}>Rs.</span>
            <span className={`chip ${discKind === 'percent' ? 'active' : ''}`} onClick={() => setDiscKind('percent')}>%</span>
          </div>
          <input placeholder={discKind === 'percent' ? '0' : '0.00'} value={discText} onChange={(e) => setDiscText(e.target.value)} style={{ width: '100%' }} />
        </div>
      ) : null}

      <div className="card" style={{ marginBottom: 16 }}>
        <h2>{t('sale.paymentTitle')}</h2>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
          {METHODS.map((m) => (
            <span key={m.id} className={`chip ${method === m.id ? 'active' : ''}`} onClick={() => setMethod(m.id)}>{m.label}</span>
          ))}
        </div>
        <div className="field">
          <label>{t('sale.receivedLabel')}</label>
          <input value={received} onChange={(e) => setReceived(e.target.value)} placeholder={net ? (net / 100).toFixed(2) : '0.00'} style={{ width: '100%' }} />
        </div>
        <div className="row" style={{ fontWeight: 700 }}>
          <span>{t('common.subtotal')}</span>
          <span className="amt">{formatRs(net)}</span>
        </div>
        {plan && plan.ok && plan.change > 0 ? (
          <div className="row"><span>{t('sale.changeDue')}</span><span className="amt">{formatRs(plan.change)}</span></div>
        ) : null}
        {plan && plan.ok && plan.credit > 0 ? (
          <div className="row"><span>{t('sale.creditNote')}</span><span className="amt">{formatRs(plan.credit)}</span></div>
        ) : null}
      </div>

      {problem ? <div className="msg msg-danger">{problem}</div> : null}
      {error ? <div className="msg msg-danger">{error}</div> : null}

      <button className="btn btn-primary" disabled={!quote || cart.lines.length === 0 || !!problem || busy} onClick={complete} style={{ width: '100%', justifyContent: 'center', fontSize: 16, padding: '14px 0' }}>
        {busy ? t('common.wait') : t('sale.completeButton')}
      </button>
    </div>
  );
}
