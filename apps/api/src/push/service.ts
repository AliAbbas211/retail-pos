import { randomUUID } from 'node:crypto';
import type { OrderRecord, OrderStatus } from '../orders/types';
import type { UnitOfWork } from '../store';
import type { PushPlatform, PushTokenRecord } from './types';

export interface PushMessage {
  title: string;
  body: string;
  /** Carried through to the app untouched, e.g. `{ orderId }` so a tap can open that order. */
  data?: Record<string, unknown>;
}

/** Whatever actually delivers the push (Expo's push API in production, a fake that just records
 * calls in tests). Must never throw -- a dead/uninstalled-app token is routine, not an error, and
 * a push failure must never be allowed to undo or block the order update that triggered it. */
export interface PushSender {
  send(tokens: string[], message: PushMessage): Promise<void>;
}

/** Only these customer-visible transitions are worth a push; PENDING is the order being placed
 * (the customer just did that themselves) and CANCELLED is usually the customer's own action too. */
const STATUS_MESSAGE: Partial<Record<OrderStatus, { title: string; body: (orderNo: string) => string }>> = {
  ACCEPTED: { title: 'Order qubool ho gaya', body: (no) => `Aap ka order ${no} qubool kar liya gaya hai.` },
  READY: { title: 'Order taiyaar hai', body: (no) => `Aap ka order ${no} taiyaar hai!` },
  COMPLETED: { title: 'Order mukammal', body: (no) => `Aap ka order ${no} mukammal ho gaya. Shukriya!` },
  REJECTED: { title: 'Order reject ho gaya', body: (no) => `Maazrat, aap ka order ${no} reject kar diya gaya hai.` },
};

export class PushService {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly sender: PushSender,
  ) {}

  /** Called by the customer app once it has a device push token (after login/on app start). */
  async registerToken(branchId: string, customerId: string, token: string, platform: PushPlatform, now: () => Date): Promise<void> {
    const trimmed = token.trim();
    if (!trimmed) return;
    const existing = await this.uow.run((r) => r.pushTokens.listByCustomer(branchId, customerId));
    const prior = existing.find((t) => t.token === trimmed);
    const rec: PushTokenRecord = {
      id: prior?.id ?? randomUUID(),
      branchId,
      customerId,
      token: trimmed,
      platform,
      createdAt: prior?.createdAt ?? now().toISOString(),
      updatedAt: now().toISOString(),
    };
    await this.uow.run((r) => r.pushTokens.upsert(rec));
  }

  /** Fire-and-forget: call this AFTER the order's own transaction has committed, never from inside
   * it -- a push is a side effect, not part of the order's own consistency guarantee. Never throws. */
  async notifyOrderStatus(branchId: string, order: OrderRecord): Promise<void> {
    const msg = STATUS_MESSAGE[order.status];
    if (!msg) return;
    try {
      const tokens = await this.uow.run((r) => r.pushTokens.listByCustomer(branchId, order.customerId));
      if (tokens.length === 0) return;
      await this.sender.send(
        tokens.map((t) => t.token),
        { title: msg.title, body: msg.body(order.orderNo), data: { orderId: order.id } },
      );
    } catch {
      // Never let a push-delivery problem surface to the staff action that triggered it.
    }
  }
}
