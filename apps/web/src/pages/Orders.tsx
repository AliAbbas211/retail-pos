import { useCallback, useEffect, useState } from 'react';
import { formatRs } from '@retail-pos/core';
import type { OrderStatus, OrderView, PaymentMethod } from '@retail-pos/sync-client';
import { useApp } from '../lib/app';
import { errorText } from '../lib/errors';
import { fill, useLang } from '../lib/i18n';

const POLL_MS = 20_000;

/** Same payment methods as the cashier Sale screen, so completing an order feels like the same
 * till, just with the cart already filled in from the order. */
const METHODS: Array<{ id: PaymentMethod; label: string }> = [
  { id: 'CASH', label: 'Cash' },
  { id: 'CARD', label: 'Card' },
  { id: 'EASYPAISA', label: 'Easypaisa' },
  { id: 'JAZZCASH', label: 'JazzCash' },
  { id: 'BANK_TRANSFER', label: 'Bank' },
];

/** Filter tabs shown to staff -- REJECTED and CANCELLED are grouped under "All" rather than their
 * own tabs, since staff mostly care about what still needs action (new/accepted/ready). */
type FilterTab = 'PENDING' | 'ACCEPTED' | 'READY' | 'COMPLETED' | 'ALL';

const STATUS_LABEL_KEY: Record<OrderStatus, string> = {
  PENDING: 'orders.statusPending',
  ACCEPTED: 'orders.statusAccepted',
  READY: 'orders.statusReady',
  COMPLETED: 'orders.statusCompleted',
  REJECTED: 'orders.statusRejected',
  CANCELLED: 'orders.statusCancelled',
};

/** Which action buttons an order in this status gets, mirroring core's ORDER_TRANSITIONS exactly
 * (PENDING -> ACCEPTED/REJECTED/CANCELLED, ACCEPTED -> READY/CANCELLED, READY -> COMPLETED/CANCELLED,
 * everything else terminal) -- the server enforces the same rule, this is just so staff aren't shown
 * a button that would fail. */
export function actionsFor(status: OrderStatus): Array<{ to: OrderStatus; labelKey: string; kind: 'primary' | 'danger' }> {
  switch (status) {
    case 'PENDING':
      return [
        { to: 'ACCEPTED', labelKey: 'orders.accept', kind: 'primary' },
        { to: 'REJECTED', labelKey: 'orders.reject', kind: 'danger' },
        { to: 'CANCELLED', labelKey: 'orders.cancel', kind: 'danger' },
      ];
    case 'ACCEPTED':
      return [
        { to: 'READY', labelKey: 'orders.markReady', kind: 'primary' },
        { to: 'CANCELLED', labelKey: 'orders.cancel', kind: 'danger' },
      ];
    case 'READY':
      return [
        { to: 'COMPLETED', labelKey: 'orders.complete', kind: 'primary' },
        { to: 'CANCELLED', labelKey: 'orders.cancel', kind: 'danger' },
      ];
    default:
      return [];
  }
}

export default function Orders() {
  const { core } = useApp();
  const { lang, t } = useLang();
  const canManage = core.session.can('orders.manage');

  const [tab, setTab] = useState<FilterTab>('PENDING');
  const [list, setList] = useState<OrderView[]>();
  const [error, setError] = useState('');
  const [openId, setOpenId] = useState<string | undefined>();
  const [busyId, setBusyId] = useState<string | undefined>();
  const [completingId, setCompletingId] = useState<string | undefined>();
  const [payMethod, setPayMethod] = useState<PaymentMethod>('CASH');
  const [onCredit, setOnCredit] = useState(false);
  const [completeNote, setCompleteNote] = useState('');

  const load = useCallback(
    async (filter: FilterTab) => {
      if (!canManage) return;
      setError('');
      try {
        setList(await core.orders.listQueue(filter === 'ALL' ? undefined : filter));
      } catch (e) {
        setList(undefined);
        setError(errorText(e, lang));
      }
    },
    [core, canManage, lang],
  );

  useEffect(() => {
    void load(tab);
    const id = window.setInterval(() => void load(tab), POLL_MS);
    return () => window.clearInterval(id);
  }, [tab, load]);

  async function act(order: OrderView, to: OrderStatus) {
    if (to === 'COMPLETED') {
      // Needs a payment first -- open the panel instead of calling the server straight away.
      setCompletingId(order.id);
      setPayMethod('CASH');
      setOnCredit(false);
      setError('');
      return;
    }
    setBusyId(order.id);
    setError('');
    try {
      await core.orders.setStatus(order.id, to);
      setOpenId(undefined);
      await load(tab);
    } catch (e) {
      setError(errorText(e, lang));
    } finally {
      setBusyId(undefined);
    }
  }

  /** Hands the order over and collects payment for it -- the server turns it into a real,
   * stock-deducting sale in the same step. `onCredit` puts the whole bill on the customer's
   * udhaar ledger instead of collecting cash/card/etc. now. */
  async function completeOrder(order: OrderView) {
    setBusyId(order.id);
    setError('');
    setCompleteNote('');
    try {
      const result = await core.orders.complete(order.id, onCredit ? { payments: [], creditAmount: order.subtotal } : { payments: [{ method: payMethod, amount: order.subtotal }] });
      setCompletingId(undefined);
      setOpenId(undefined);
      setCompleteNote(fill(t('orders.completedNote'), { receipt: result.sale.receiptNo }));
      await load(tab);
    } catch (e) {
      setError(errorText(e, lang));
    } finally {
      setBusyId(undefined);
    }
  }

  function customerLabel(customerId: string): string {
    const c = core.cache.customer(customerId);
    return c ? (c.phone ? `${c.name} · ${c.phone}` : c.name) : customerId;
  }

  if (!canManage) {
    return <div className="msg msg-danger">{t('orders.permission')}</div>;
  }

  const TABS: FilterTab[] = ['PENDING', 'ACCEPTED', 'READY', 'COMPLETED', 'ALL'];

  return (
    <div>
      <h1 className="page-title">{t('nav.orders')}</h1>

      <div className="search-row" style={{ justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {TABS.map((tb) => (
            <span key={tb} className={`chip ${tab === tb ? 'active' : ''}`} onClick={() => setTab(tb)}>
              {tb === 'ALL' ? t('common.all') : t(STATUS_LABEL_KEY[tb])}
              {tb === 'PENDING' && list && tab === 'PENDING' && list.length > 0 ? ` (${list.length})` : ''}
            </span>
          ))}
        </div>
        <button className="btn btn-secondary" onClick={() => void load(tab)}>{t('orders.refresh')}</button>
      </div>

      {error ? <div className="msg msg-danger">{error}</div> : null}
      {completeNote ? <div className="msg msg-ok">{completeNote}</div> : null}
      {!error && !list ? <div className="empty">{t('orders.loading')}</div> : null}

      {list ? (
        <div className="card" style={{ padding: 0 }}>
          {list.length === 0 ? (
            <div className="empty">{t('orders.noneInQueue')}</div>
          ) : (
            list.map((o) => (
              <div key={o.id}>
                <div className="row" style={{ cursor: 'pointer' }} onClick={() => setOpenId(openId === o.id ? undefined : o.id)}>
                  <span>
                    <strong>{o.orderNo}</strong> · {customerLabel(o.customerId)}
                    <span className="pill" style={{ marginLeft: 8 }}>{t(STATUS_LABEL_KEY[o.status])}</span>
                  </span>
                  <span className="amt">{formatRs(o.subtotal)}</span>
                </div>
                {openId === o.id ? (
                  <div style={{ padding: '0 16px 16px' }}>
                    <div className="msg" style={{ marginBottom: 10 }}>
                      {t('orders.placedAt')}: {new Date(o.createdAt).toLocaleString()}
                    </div>
                    {o.lines.map((l) => (
                      <div className="row" key={l.productId}>
                        <span>{l.name} × {l.quantity}</span>
                        <span className="amt">{formatRs(l.lineTotal)}</span>
                      </div>
                    ))}
                    {o.note ? <div className="msg" style={{ marginTop: 8 }}>{t('orders.note')}: {o.note}</div> : null}
                    <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
                      {actionsFor(o.status).map((a) => (
                        <button
                          key={a.to}
                          className={`btn ${a.kind === 'danger' ? 'btn-danger' : 'btn-primary'}`}
                          disabled={busyId === o.id}
                          onClick={() => void act(o, a.to)}
                        >
                          {busyId === o.id ? t('common.wait') : t(a.labelKey)}
                        </button>
                      ))}
                    </div>
                    {completingId === o.id ? (
                      <div className="card" style={{ marginTop: 12 }}>
                        <h2>{t('orders.completeTitle')}</h2>
                        <div className="row" style={{ fontWeight: 700 }}>
                          <span>{t('common.subtotal')}</span>
                          <span className="amt">{formatRs(o.subtotal)}</span>
                        </div>
                        <label style={{ display: 'flex', alignItems: 'center', gap: 6, margin: '10px 0' }}>
                          <input type="checkbox" checked={onCredit} onChange={(e) => setOnCredit(e.target.checked)} />
                          {t('orders.putOnCredit')}
                        </label>
                        {!onCredit ? (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
                            {METHODS.map((m) => (
                              <span key={m.id} className={`chip ${payMethod === m.id ? 'active' : ''}`} onClick={() => setPayMethod(m.id)}>{m.label}</span>
                            ))}
                          </div>
                        ) : null}
                        <div style={{ display: 'flex', gap: 8 }}>
                          <button className="btn btn-primary" disabled={busyId === o.id} onClick={() => void completeOrder(o)}>
                            {busyId === o.id ? t('common.wait') : t('orders.confirmComplete')}
                          </button>
                          <button className="btn btn-secondary" disabled={busyId === o.id} onClick={() => setCompletingId(undefined)}>{t('common.cancel')}</button>
                        </div>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}
