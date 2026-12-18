import { useMemo, useState, type KeyboardEvent } from 'react';
import { categoryIconKey, discountExceedsCashierLimit, formatRs, vividPalette, type Discount, type IconKey } from '@retail-pos/core';
import { buildReceipt, parseRupees, planPayment, renderReceipt, toAscii, toEscPos, toQuoteInput } from '@retail-pos/pos-kit';
import { whatsappNumber, type PaymentMethod, type ProductSnapshot } from '@retail-pos/sync-client';
import { useApp } from '../lib/app';
import { errorText } from '../lib/errors';
import { holdBill, listHeldBills, removeHeldBill, type HeldBill } from '../lib/held-bills';
import { Icon } from '../lib/icons';
import { useLang } from '../lib/i18n';
import { isQuickSaleProduct, quickSaleProductInput } from '../lib/quick-sale';
import { printUsbEscPos, usbPrintingSupported } from '../lib/webusb-print';

/** Same order/keys as the customer app's category chips (apps/pos/src/lib/customer/strings.ts),
 * so a cashier who also sees the customer app recognizes the same groups. */
const CATEGORIES: ReadonlyArray<IconKey> = ['produce', 'bakery', 'dairy', 'egg', 'drink', 'snack', 'spice', 'grocery', 'household', 'personalCare', 'generic'];

/** What's on screen: the Snap Retail-style category "home" grid, a single category's products,
 * every product ('all'), or (handled separately) a live search-results list. */
type BrowseView = 'home' | 'all' | IconKey;

function hashCode(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h << 5) - h + s.charCodeAt(i);
  return h;
}

/** The home screen: a big tile per category, exactly like Snap Retail's cashier landing screen --
 * tap a category to drill into its products, instead of starting on a flat list of everything. No
 * third-party photo is fetched here (an earlier version tried loremflickr/picsum placeholders --
 * both are unreliable free hotlink services that can block or go down without warning, which is not
 * acceptable for a screen a cashier depends on all day); the icon-on-colour-swatch look below is the
 * deliberate design, not a fallback, until the shop uploads a real photo for an item. */
function CategoryTile({ catKey, label, count, onOpen }: { catKey: IconKey | 'all'; label: string; count: number; onOpen: () => void }) {
  const swatch = vividPalette[Math.abs(hashCode(catKey)) % vividPalette.length];
  return (
    <button type="button" className="category-tile" style={{ background: `linear-gradient(165deg, ${swatch.bg}, ${swatch.bg}cc)` }} onClick={onOpen}>
      <span className="category-tile-fallback" style={{ color: swatch.fg }}>
        <Icon name={catKey === 'all' ? 'generic' : catKey} size={40} />
      </span>
      <span className="category-tile-overlay-flat">
        <span className="category-tile-name" style={{ color: swatch.fg }}>{label}</span>
        <span className="category-tile-count" style={{ background: 'rgba(0,0,0,0.12)', color: swatch.fg }}>{count}</span>
      </span>
    </button>
  );
}

/** A real product photo (uploaded in Settings > Items) when there is one, else the same
 * icon-on-colour-swatch design as the category tiles -- see the note above on why this isn't a
 * fetched placeholder photo. */
function ProductTile({ product, onAdd, imageUrl }: { product: ProductSnapshot; onAdd: () => void; imageUrl: string | undefined }) {
  const key = categoryIconKey(product.name);
  const swatch = vividPalette[Math.abs(hashCode(product.id)) % vividPalette.length];
  const [failed, setFailed] = useState(false);
  const [justAdded, setJustAdded] = useState(false);
  const src = failed ? undefined : imageUrl;
  return (
    <button
      type="button"
      className={`product-tile${justAdded ? ' product-tile-added' : ''}`}
      onClick={() => {
        onAdd();
        setJustAdded(true);
        window.setTimeout(() => setJustAdded(false), 450);
      }}
    >
      {src ? (
        <img src={src} alt="" className="product-tile-img" onError={() => setFailed(true)} loading="lazy" />
      ) : (
        <span className="product-tile-icon" style={{ background: swatch.bg, color: swatch.fg }}>
          <Icon name={key} size={26} />
        </span>
      )}
      <span className="product-tile-name">{product.name}</span>
      <span className="product-tile-price">{formatRs(product.salePrice)}</span>
      <span className="product-tile-check" aria-hidden="true">✓</span>
    </button>
  );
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
  const [view, setView] = useState<BrowseView>('home');
  const [method, setMethod] = useState<PaymentMethod>('CASH');
  const [received, setReceived] = useState('');
  const [discKind, setDiscKind] = useState<'fixed' | 'percent'>('fixed');
  const [discText, setDiscText] = useState('');
  const [customerText, setCustomerText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [printNote, setPrintNote] = useState('');
  const [heldBills, setHeldBills] = useState<HeldBill[]>(() => listHeldBills());
  const [showHeld, setShowHeld] = useState(false);
  const [quickRs, setQuickRs] = useState('');
  const [quickBusy, setQuickBusy] = useState(false);

  const results = useMemo(
    () => (search.trim() ? core.cache.search(search).filter((p) => !isQuickSaleProduct(p.name)) : []),
    [core, search, version],
  );

  // The Snap Retail-style category browser: the screen opens on a grid of category tiles (the "home"
  // view); tapping one drills into that category's products; tapping a product tile adds it to the cart.
  // All of this is skipped while the cashier is actively searching/scanning (see `results` above).
  // Quick Rs leaves behind a one-off "Quick Sale" product (see quick-sale.ts) -- it's a receipt line,
  // not a real catalog item, so it's kept out of browsing/search here (the cart line that was already
  // added for it is untouched).
  const allProducts = useMemo(() => core.cache.products().filter((p) => !isQuickSaleProduct(p.name)), [core, version]);
  const categoryCounts = useMemo(() => {
    const counts = new Map<IconKey, number>();
    for (const p of allProducts) {
      const key = categoryIconKey(p.name);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  }, [allProducts]);
  const browseProducts = useMemo(() => {
    if (search.trim() || view === 'home') return [];
    const inCat = view === 'all' ? allProducts : allProducts.filter((p) => categoryIconKey(p.name) === view);
    return inCat.slice(0, 80);
  }, [allProducts, view, search]);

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

  /**
   * A one-off amount with no catalog entry (a service, a random item not in the system yet, a
   * rounding adjustment). Rather than faking it with a discount on some other product -- which a
   * cashier's discount-limit would usually block -- this creates a tiny one-time product priced at
   * exactly the typed amount and adds it to the cart like any other item, so the rest of checkout
   * (stock, payment, receipt) works completely normally. Needs the internet (creating a product does).
   */
  async function addQuickItem() {
    const input = quickSaleProductInput(quickRs, t('sale.quickItemName'));
    if (!input) {
      setError(t('errors.VALIDATION_FAILED'));
      return;
    }
    setQuickBusy(true);
    setError('');
    try {
      const product = await core.catalog.createProduct(input);
      dispatch({ type: 'add', productId: product.id, quantity: 1 });
      setQuickRs('');
    } catch (e) {
      setError(errorText(e, lang));
    } finally {
      setQuickBusy(false);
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

  /** Sets the current bill aside (customer stepped out, forgot wallet, etc.) so the next customer
   * can be served right away, and clears the screen for them. */
  function holdCurrentBill() {
    if (cart.lines.length === 0) return;
    holdBill({ cart, discKind, discText, ...(customer && { customerLabel: `${customer.name} · ${customer.phone}` }) });
    dispatch({ type: 'clear' });
    setDiscKind('fixed');
    setDiscText('');
    setReceived('');
    setHeldBills(listHeldBills());
  }

  function resumeHeldBill(bill: HeldBill) {
    // Don't silently overwrite whatever the cashier already has on screen -- hold it (or finish/clear
    // it) first, same as this held bill was set aside, before switching to the one being resumed.
    if (cart.lines.length > 0) {
      setError(t('sale.resumeOverwriteBlocked'));
      return;
    }
    dispatch({ type: 'load', cart: bill.cart });
    setDiscKind(bill.discKind);
    setDiscText(bill.discText);
    removeHeldBill(bill.id);
    setHeldBills(listHeldBills());
    setShowHeld(false);
  }

  function discardHeldBill(id: string) {
    removeHeldBill(id);
    setHeldBills(listHeldBills());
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
      <div className="row" style={{ alignItems: 'center' }}>
        <h1 className="page-title" style={{ marginBottom: 0 }}>{t('nav.sale')}</h1>
        <button className="btn btn-secondary" onClick={() => setShowHeld(true)}>
          {t('sale.heldBillsButton')}{heldBills.length > 0 ? ` (${heldBills.length})` : ''}
        </button>
      </div>

      {showHeld ? (
        <div className="card" style={{ marginBottom: 16 }}>
          <div className="row">
            <h2>{t('sale.heldBillsTitle')}</h2>
            <button className="btn btn-secondary" onClick={() => setShowHeld(false)}>{t('common.close')}</button>
          </div>
          {heldBills.length === 0 ? (
            <div className="empty">{t('sale.heldBillsEmpty')}</div>
          ) : (
            heldBills.map((b) => {
              const count = b.cart.lines.reduce((a, l) => a + l.quantity, 0);
              return (
                <div key={b.id} className="row">
                  <span>
                    {new Date(b.heldAt).toLocaleTimeString()} · {count} {t('sale.heldBillItems')}
                    {b.customerLabel ? ` · ${b.customerLabel}` : ''}
                  </span>
                  <span style={{ display: 'flex', gap: 8 }}>
                    <button className="btn btn-primary" onClick={() => resumeHeldBill(b)}>{t('sale.resumeButton')}</button>
                    <button className="btn btn-danger" onClick={() => discardHeldBill(b.id)}>{t('sale.discardButton')}</button>
                  </span>
                </div>
              );
            })
          )}
        </div>
      ) : null}

      <div className="search-row">
        <input placeholder={t('sale.searchPlaceholder')} value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={onSearchKeyDown} autoFocus />
        <input
          value={quickRs}
          onChange={(e) => setQuickRs(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void addQuickItem()}
          placeholder={t('sale.quickRsPlaceholder')}
          inputMode="decimal"
          style={{ width: 110 }}
        />
        <button className="btn btn-secondary" disabled={quickBusy || !quickRs.trim()} onClick={() => void addQuickItem()}>
          {quickBusy ? t('common.wait') : t('sale.quickAddButton')}
        </button>
      </div>

      <div className="sale-layout">
        <div className="sale-browse">
          {results.length > 0 ? (
            <div className="card" style={{ padding: 0, marginBottom: 16 }}>
              {results.map((p) => (
                <div key={p.id} className="row" style={{ cursor: 'pointer' }} onClick={() => { dispatch({ type: 'add', productId: p.id, quantity: 1 }); setSearch(''); }}>
                  <span>{p.name}</span>
                  <span className="amt">{formatRs(p.salePrice)}</span>
                </div>
              ))}
            </div>
          ) : view === 'home' ? (
            <div className="category-grid">
              <CategoryTile catKey="all" label={t('category.all')} count={allProducts.length} onOpen={() => setView('all')} />
              {CATEGORIES.map((key) => (
                <CategoryTile key={key} catKey={key} label={t(`category.${key}`)} count={categoryCounts.get(key) ?? 0} onOpen={() => setView(key)} />
              ))}
            </div>
          ) : (
            <>
              <div className="category-row">
                <span className="chip chip-back" onClick={() => setView('home')}>{t('common.back')}</span>
                <span className="chip active">{view === 'all' ? t('category.all') : t(`category.${view}`)}</span>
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
        </div>

        <div className="sale-cart card">
          <h2>{t('sale.cartTitle')}</h2>
          {cart.lines.length === 0 ? (
            <div className="empty">{t('sale.cartEmpty')}</div>
          ) : (
            <div className="cart-lines-scroll">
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
            </div>
          )}
          {cart.lines.length > 0 ? (
            <div className="cart-summary">
              <div className="cart-summary-row">
                <span>{t('common.subtotal')}</span>
                <span className="amt">{formatRs(net)}</span>
              </div>
              <button className="btn btn-secondary" disabled={busy} onClick={holdCurrentBill} style={{ marginBottom: 8, width: '100%', justifyContent: 'center' }}>
                {t('sale.holdButton')}
              </button>
              <button className="btn btn-primary cart-checkout" disabled={!quote || cart.lines.length === 0 || !!problem || busy} onClick={complete}>
                {busy ? t('common.wait') : t('sale.completeButton')}
              </button>
            </div>
          ) : null}
        </div>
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
