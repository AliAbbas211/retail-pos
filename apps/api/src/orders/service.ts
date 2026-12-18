import { randomUUID } from 'node:crypto';
import { calculateOrder, canTransition, dayBounds, remainingAllowance, type OrderStatus } from '@retail-pos/core';
import type { ProductRecord } from '../products/types';
import type { PushService } from '../push/service';
import type { SalesService, Staff } from '../sales/service';
import type { SaleInput, SaleRecord } from '../sales/types';
import { UniqueViolationError, type Repos, type UnitOfWork } from '../store';
import type { OrderInput, OrderRecord } from './types';

export type OrderErrorCode =
  | 'VALIDATION_FAILED'
  | 'CUSTOMER_NOT_FOUND'
  | 'PRODUCT_NOT_FOUND'
  | 'PURCHASE_LIMIT_EXCEEDED'
  | 'NOT_FOUND'
  | 'TRANSITION_INVALID';

export class OrderError extends Error {
  constructor(
    public readonly code: OrderErrorCode,
    public readonly details: string[] = [],
  ) {
    super(code);
    this.name = 'OrderError';
  }
}

const orderNoOf = (n: number): string => `ORD-${String(n).padStart(6, '0')}`;
const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);

/**
 * Online orders placed by customers through the customer app. A separate flow from in-store
 * `POST /sales`: no discounts, payment or stock movement here — staff accepts the order (checks
 * stock, pricing is already locked in) and turns it into a real sale at pickup/delivery time.
 */
export class OrderService {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly now: () => Date,
    /** Used only by complete(), to turn a picked-up order into a real sale in the same transaction. */
    private readonly sales?: SalesService,
    /** Pushes a notice to the customer's phone when staff move the order along. Optional so plain
     * order-flow tests don't need to wire a sender; always provided by the real app. */
    private readonly push?: PushService,
  ) {}

  /** Prices come from the server's current product list, never the app. Idempotent by `clientId`. */
  async placeOrder(branchId: string, customerId: string, input: OrderInput): Promise<{ order: OrderRecord; created: boolean }> {
    if (!input.clientId) throw new OrderError('VALIDATION_FAILED', ['CLIENT_ID_REQUIRED']);

    const replay = await this.uow.run((r) => r.orders.findOrderByClientId(branchId, input.clientId));
    if (replay) return { order: replay, created: false };

    this.validateShape(input);

    try {
      return await this.uow.run((r) => this.write(r, branchId, customerId, input));
    } catch (err) {
      if (err instanceof UniqueViolationError && err.constraint === 'orders_branch_client_uq') {
        const winner = await this.uow.run((r) => r.orders.findOrderByClientId(branchId, input.clientId));
        if (winner) return { order: winner, created: false };
      }
      throw err;
    }
  }

  /** `customerId` scopes the lookup to that customer's own order when given (customer app); omit it for staff. */
  async getOrder(branchId: string, id: string, customerId?: string): Promise<OrderRecord> {
    return this.uow.run(async (r) => {
      const order = await r.orders.findOrder(branchId, id);
      if (!order || (customerId !== undefined && order.customerId !== customerId)) throw new OrderError('NOT_FOUND');
      return order;
    });
  }

  async listMyOrders(branchId: string, customerId: string): Promise<OrderRecord[]> {
    return this.uow.run((r) => r.orders.listOrdersByCustomer(branchId, customerId));
  }

  /** Staff's order queue, optionally filtered to one status (e.g. PENDING to work through). */
  async listOrders(branchId: string, status?: OrderStatus): Promise<OrderRecord[]> {
    return this.uow.run((r) => r.orders.listOrders(branchId, status));
  }

  /** Staff (or the customer, for CANCELLED) moves an order through its lifecycle. COMPLETED goes
   * through complete() below instead -- it needs a payment, this doesn't. */
  async setStatus(branchId: string, id: string, to: OrderStatus): Promise<OrderRecord> {
    const updated = await this.uow.run(async (r) => {
      const order = await r.orders.findOrder(branchId, id);
      if (!order) throw new OrderError('NOT_FOUND');
      if (!canTransition(order.status, to)) throw new OrderError('TRANSITION_INVALID', [`${order.status}->${to}`]);
      const u: OrderRecord = { ...order, status: to, updatedAt: this.now().toISOString() };
      await r.orders.updateOrder(u);
      return u;
    });
    // After the transaction commits, not inside it -- a push is a side effect of the status change,
    // never part of its atomicity guarantee (see PushService.notifyOrderStatus).
    await this.push?.notifyOrderStatus(branchId, updated);
    return updated;
  }

  /**
   * Staff hands the order over (pickup/delivery) and collects payment for it: this is the one
   * moment an online order turns into a real, stock-deducting sale -- exactly what an in-store
   * `POST /sales` does, just sourced from the order's own locked-in lines instead of a fresh cart.
   * Both the sale and the order's status change happen in ONE transaction, so there's no way to end
   * up with stock deducted but the order still "Ready", or the order "Complete" with nothing sold.
   */
  async complete(
    branchId: string,
    staff: Staff,
    id: string,
    payment: { payments: SaleInput['payments']; creditAmount?: number },
  ): Promise<{ order: OrderRecord; sale: SaleRecord }> {
    const sales = this.sales;
    if (!sales) throw new OrderError('NOT_FOUND'); // wiring mistake, not a real user-facing case
    const result = await this.uow.run(async (r) => {
      const order = await r.orders.findOrder(branchId, id);
      if (!order) throw new OrderError('NOT_FOUND');
      if (!canTransition(order.status, 'COMPLETED')) throw new OrderError('TRANSITION_INVALID', [`${order.status}->COMPLETED`]);

      const saleInput: SaleInput = {
        // Deterministic from the order itself, so a retried request can never ring up the same
        // order twice -- the database's own (branch, clientId) uniqueness rule is the real guard.
        clientId: `order-${order.id}`,
        customerId: order.customerId,
        items: order.lines.map((l) => ({ productId: l.productId, quantity: l.quantity })),
        payments: payment.payments,
        ...(payment.creditAmount !== undefined && { creditAmount: payment.creditAmount }),
      };
      // Current shelf price at hand-over time, same as any other sale -- not the price snapshotted
      // when the order was placed, which may since have changed.
      const { sale } = await sales.writeSale(r, staff, saleInput, this.now());

      const updated: OrderRecord = { ...order, status: 'COMPLETED', updatedAt: this.now().toISOString() };
      await r.orders.updateOrder(updated);
      return { order: updated, sale };
    });
    await this.push?.notifyOrderStatus(branchId, result.order);
    return result;
  }

  private validateShape(input: OrderInput): void {
    const errors = new Set<string>();
    const items = Array.isArray(input.items) ? input.items : [];
    if (items.length === 0) errors.add('EMPTY_ORDER');
    const seen = new Set<string>();
    for (const item of items) {
      if (!item.productId) errors.add('PRODUCT_ID_REQUIRED');
      if (!Number.isFinite(item.quantity) || item.quantity <= 0) errors.add('QUANTITY_INVALID');
      if (item.productId) {
        if (seen.has(item.productId)) errors.add('PRODUCT_REPEATED');
        seen.add(item.productId);
      }
    }
    if (input.note !== undefined && (typeof input.note !== 'string' || input.note.length > 500)) errors.add('NOTE_INVALID');
    if (errors.size > 0) throw new OrderError('VALIDATION_FAILED', [...errors]);
  }

  private async write(
    r: Repos,
    branchId: string,
    customerId: string,
    input: OrderInput,
  ): Promise<{ order: OrderRecord; created: boolean }> {
    const customer = await r.customers.findCustomerForUpdate(branchId, customerId);
    if (!customer) throw new OrderError('CUSTOMER_NOT_FOUND');

    const products: ProductRecord[] = [];
    for (const item of input.items) {
      const product = await r.products.findProduct(branchId, item.productId);
      if (!product) throw new OrderError('PRODUCT_NOT_FOUND', [item.productId]);
      products.push(product);
    }

    await this.assertPurchaseLimits(r, branchId, customerId, input, products);

    const calc = calculateOrder(
      input.items.map((item, i) => ({
        productId: item.productId,
        name: products[i]!.name,
        unitPrice: products[i]!.salePrice,
        quantity: item.quantity,
      })),
    );

    const createdAt = this.now().toISOString();
    const order: OrderRecord = {
      id: randomUUID(),
      branchId,
      orderNo: orderNoOf(await r.orders.nextOrderNo(branchId)),
      clientId: input.clientId,
      customerId,
      status: 'PENDING',
      lines: calc.lines,
      itemCount: calc.itemCount,
      subtotal: calc.subtotal,
      ...(input.note && { note: input.note }),
      createdAt,
      updatedAt: createdAt,
    };

    await r.orders.insertOrder(order);
    return { order, created: true };
  }

  /** Same PER_DAY purchase-limit rule as in-store billing (sales/service.ts), counted against this customer's own orders of the shop day. */
  private async assertPurchaseLimits(
    r: Repos,
    branchId: string,
    customerId: string,
    input: OrderInput,
    products: ProductRecord[],
  ): Promise<void> {
    const requested = new Map<string, number>();
    input.items.forEach((item) => requested.set(item.productId, (requested.get(item.productId) ?? 0) + item.quantity));

    let todaysOrders: OrderRecord[] | undefined;
    const violations: string[] = [];

    for (const [productId, quantity] of requested) {
      const limit = products.find((p) => p.id === productId)?.purchaseLimit;
      if (!limit) continue;

      let alreadyBought = 0;
      if (limit.period === 'PER_DAY') {
        if (!todaysOrders) {
          const { start, endExclusive } = dayBounds(this.now());
          todaysOrders = (await r.orders.listOrdersByCustomer(branchId, customerId)).filter(
            (o) =>
              o.status !== 'REJECTED' &&
              o.status !== 'CANCELLED' &&
              new Date(o.createdAt) >= start &&
              new Date(o.createdAt) < endExclusive,
          );
        }
        alreadyBought = sum(
          todaysOrders.flatMap((o) => o.lines.filter((l) => l.productId === productId).map((l) => l.quantity)),
        );
      }
      if (Math.round(quantity * 1000) > Math.round(remainingAllowance(limit, alreadyBought) * 1000)) violations.push(productId);
    }
    if (violations.length > 0) throw new OrderError('PURCHASE_LIMIT_EXCEEDED', violations);
  }
}
