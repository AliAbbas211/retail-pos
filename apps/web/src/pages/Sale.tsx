import { useMemo, useState, type KeyboardEvent } from 'react';
import { categoryIconKey, discountExceedsCashierLimit, formatRs, vividPalette, type Discount, type IconKey } from '@retail-pos/core';
import { buildReceipt, parseRupees, planPayment, renderReceipt, toAscii, toEscPos, toQuoteInput } from '@retail-pos/pos-kit';
import { whatsappNumber, type PaymentMethod, type ProductSnapshot } from '@retail-pos/sync-client';
import { useApp } from '../lib/app';
import { errorText } from '../lib/errors';
import { Icon } from '../lib/icons';
import { useLang } from '../lib/i18n';
import { printUsbEscPos, usbPrintingSupported } from '../lib/webusb-print';

/** Same order/keys as the customer app's category chips (apps/pos/src/lib/customer/strings.ts),
 * so a cashier who also sees the customer app recognizes the same groups. 'all' shows everything. */
const CATEGORIES: ReadonlyArray<IconKey | 'all'> = ['all', 'produce', 'bakery', 'dairy', 'egg', 'drink', 'snack', 'spice', 'grocery', 'household', 'personalCare', 'generic'];

/** A product photo when there is one; otherwise a bright colour tile with a category icon -- the
 * same "candy tile" look the customer app and native POS already use (packages/core/catalog-icons). */
function ProductTile({ product, onAdd, imageUrl }: { product: ProductSnapshot; onAdd: () => void; imageUrl: string | undefined }) {
  const key = categoryIconKey(product.name);
  const swatch = vividPalette[Math.abs(hashCode(product.id)) % vividPalette.length];
  return (
    <button type="button" className="product-tile" onClick={onAdd}>
      {imageUrl ? (
        <img src={imageUrl} alt="" className="product-tile-img" />
      ) : (
        <span className="product-tile-icon" style={{ background: swatch.bg, color: swatch.fg }}>
          <Icon name={key} size={26} />
        </span>
      )}
      <span className="product-tile-name">{product.name}</span>
      <span className="product-tile-price">{formatRs(product.salePrice)}</span>
    </button>
  );
}

function hashCode(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h << 5) - h + s.charCodeAt(i);
  return h;
}

const METHODS: Array<{ id: PaymentMethod; label: string }> = [
  { id: 'CASH', label: 'Cash' },
  { id: 'CARD', label: 'Card' },
  { id: 'EASYPAISA', label: 'Easypaisa' },
  { id: 'JAZZCASH', label: 'JazzCash' },
  { id: 'BANK_TRANSFER', label: 'Bank' },
];

export default function Sale() {
  const { core, cart, dispatch, syncNow, receipt, setReceipt, version } = useApp();
  const { lang, t } = useLang();
  const user = core.session.user();
  const canDiscount = core.session.can('discount.give');

  const [search, setSearch] = useState('');
  const [activeCat, setActiveCat] = useState<IconKey | 'all'>('all');
  const [method, setMethod] = useState<PaymentMethod>('CASH');
  const [received, setReceived] = useState('');
  const [discKind, setDiscKind] = useState<'fixed' | 'percent'>('fixed');
  const [discText, setDiscText] = useState('');
  const [customerText, setCustomerText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [printNote, setPrintNote] = useState('');

  const results = useMemo(() => (search.trim() ? core.cache.search(search) : []), [core, search, version]);

  // The Snap Retail-style category browser: tap a category, tap a product tile, it's in the cart.
  // Only shown while the cashier isn't actively searching/scanning.
  const allProducts = useMemo(() => core.cache.products(), [core, version]);
  const categoryCounts = useMemo(() => {
    const counts = new Map<IconKey, number>();
    for (const p of allProducts) {
      const key = categoryIconKey(p.name);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  }, [allProducts]);
  const browseProducts = useMemo(() => {
    if (search.trim()) return [];
    const inCat = activeCat === 'all' ? allProducts : allProducts.filter((p) => categoryIconKey(p.name) === activeCat);
    return inCat.slice(0, 60);
  }, [allProducts, activeCat, search]);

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
      const sold = await core.shop.sell({ ...input, ...(customer && { customerId: customer.id }), payments: plan.payments, creditAmount: plan.credit });
      setReceipt(
        buildReceipt({
          profile: core.profile,
          cashier: user?.name ?? '',
          clientId: sold.clientId,
          soldAt: new Date().toISOString(),
          quote: sold.quote,
          ...(customer && { customerName: customer.name, customerPhone: customer.phone }),
          payments: plan.payments,
          credit: plan.credit,
          ...(receivedPaisa !== undefined && plan.change > 0 && { tendered: receivedPaisa, change: plan.change }),
        }),
      );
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
    setReceipt(undefined);
    setPrintNote('');
  }

  /**
   * Prints straight to the counter's USB receipt printer -- no Android app, no OS print dialog.
   * Chrome/Edge's WebUSB API sends the raw ESC/POS bytes directly to the printer once it's paired
   * (paired once from Settings, or here on first use). Firefox/Safari, or a printer set up as a
   * normal network/system printer, fall back to the browser's own print dialog.
   */
  async function print() {
    if (!receipt) return;
    const lines = renderReceipt(receipt, { width: core.profile.paperWidth });
    if (usbPrintingSupported()) {
      const ok = await printUsbEscPos(toEscPos(lines, { cut: true }));
      if (ok) return;
      setPrintNote(t('receipt.usbPrintFailed'));
    }
    window.print();
  }

  function shareWhatsApp() {
    if (!receipt) return;
    const lines = renderReceipt(receipt, { width: core.profile.paperWidth });
    const text = encodeURIComponent('```\n' + lines.join('\n') + '\n```');
    const phone = receipt.customerPhone ? whatsappNumber(receipt.customerPhone) : undefined;
    window.open(phone ? `https://wa.me/${phone}?text=${text}` : `https://api.whatsapp.com/send?text=${text}`, '_blank');
  }

  if (receipt) {
    const lines = renderReceipt(receipt, { width: core.profile.paperWidth });
    return (
      <div>
        <h1 className="page-title no-print">{t('nav.sale')}</h1>
        <div className="card no-print" style={{ textAlign: 'center', padding: '24px 40px' }}>
          <div className="msg msg-ok" style={{ display: 'inline-block', marginBottom: 16 }}>
            {t('sale.completed')}
          </div>
          <div style={{ fontSize: 36, fontWeight: 800, marginBottom: 20 }}>{formatRs(receipt.netTotal)}</div>
        </div>
        <div className="card receipt-paper" style={{ maxWidth: 340, margin: '0 auto 16px', fontFamily: 'monospace', fontSize: 13, whiteSpace: 'pre-wrap' }}>
          {toAscii(lines.join('\n'))}
        </div>
        {printNote ? <div className="msg msg-ok no-print">{printNote}</div> : null}
        <div className="no-print" style={{ display: 'flex', flexDirection: 'column', gap: 10, maxWidth: 340, margin: '0 auto' }}>
          <button className="btn btn-secondary" onClick={() => void print()}>{t('receipt.print')}</button>
          <button className="btn btn-secondary" onClick={shareWhatsApp}>{t('receipt.whatsappShare')}</button>
          <button className="btn btn-primary" onClick={newSale}>{t('receipt.newBill')}</button>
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
      ) : (
        <>
          <div className="category-row">
            {CATEGORIES.map((key) => (
              <span key={key} className={`chip ${activeCat === key ? 'active' : ''}`} onClick={() => setActiveCat(key)}>
                {key !== 'all' ? <Icon name={key} size={15} /> : null}
                {t(`category.${key}`)}
                {key !== 'all' ? <span className="chip-count">{categoryCounts.get(key) ?? 0}</span> : null}
              </span>
            ))}
          </div>
          {browseProducts.length === 0 ? (
            <div className="card empty" style={{ marginBottom: 16 }}>{t('sale.noItemsInCategory')}</div>
          ) : (
            <div className="product-grid">
              {browseProducts.map((p) => (
                <ProductTile key={p.id} product={p} imageUrl={core.catalog.imageUrl(p.id)} onAdd={() => dispatch({ type: 'add', productId: p.id, quantity: 1 })} />
              ))}
            </div>
          )}
        </>
      )}

      <div className="card" style={{ marginBottom: 16, marginTop: 16 }}>
        <h2>{t('sale.cartTitle')}</h2>
        {cart.lines.length === 0 ? (
          <div className="empty">{t('sale.cartEmpty')}</div>
        ) : (
          <>
            <div className="cart-line cart-line-head">
              <span>{t('sale.cartColItem')}</span>
              <span>{t('sale.cartColPrice')}</span>
              <span>{t('sale.cartColQty')}</span>
              <span>{t('sale.cartColTotal')}</span>
              <span />
            </div>
            {quote?.lines.map((l) => (
              <div key={l.productId} className="cart-line">
                <span className="cart-line-name">{l.name}</span>
                <span className="amt">{formatRs(l.unitPrice)}</span>
                <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <button className="btn btn-secondary" style={{ padding: '2px 9px' }} onClick={() => dispatch({ type: 'setQuantity', productId: l.productId, quantity: l.quantity - 1 })}>−</button>
                  {l.quantity}
                  <button className="btn btn-secondary" style={{ padding: '2px 9px' }} onClick={() => dispatch({ type: 'setQuantity', productId: l.productId, quantity: l.quantity + 1 })}>+</button>
                </span>
                <span className="amt">{formatRs(l.gross - l.discountAmount)}</span>
                <button className="btn btn-danger" style={{ padding: '2px 9px' }} onClick={() => dispatch({ type: 'remove', productId: l.productId })}>{t('common.remove')}</button>
              </div>
            ))}
          </>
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
