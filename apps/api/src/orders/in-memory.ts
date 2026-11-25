import { UniqueViolationError } from '../store';
import type { OrderRecord, OrderRepository, OrderStatus } from './types';

export class InMemoryOrderRepository implements OrderRepository {
  private orders: OrderRecord[] = [];
  private counters = new Map<string, number>();

  snapshot() {
    return structuredClone({ o: this.orders, c: [...this.counters.entries()] });
  }
  restore(s: ReturnType<InMemoryOrderRepository['snapshot']>): void {
    this.orders = s.o;
    this.counters = new Map(s.c);
  }

  async insertOrder(o: OrderRecord) {
    if (this.orders.some((x) => x.branchId === o.branchId && x.clientId === o.clientId)) {
      throw new UniqueViolationError('orders_branch_client_uq');
    }
    if (this.orders.some((x) => x.branchId === o.branchId && x.orderNo === o.orderNo)) {
      throw new UniqueViolationError('orders_branch_no_uq');
    }
    this.orders.push(structuredClone(o));
  }

  async findOrder(branchId: string, id: string) {
    const o = this.orders.find((x) => x.branchId === branchId && x.id === id);
    return o && structuredClone(o);
  }

  async findOrderByClientId(branchId: string, clientId: string) {
    const o = this.orders.find((x) => x.branchId === branchId && x.clientId === clientId);
    return o && structuredClone(o);
  }

  async listOrdersByCustomer(branchId: string, customerId: string) {
    return this.orders
      .filter((x) => x.branchId === branchId && x.customerId === customerId)
      .map((x) => structuredClone(x))
      .reverse();
  }

  async listOrders(branchId: string, status?: OrderStatus) {
    return this.orders
      .filter((x) => x.branchId === branchId && (status === undefined || x.status === status))
      .map((x) => structuredClone(x))
      .reverse();
  }

  async updateOrder(o: OrderRecord) {
    const i = this.orders.findIndex((x) => x.branchId === o.branchId && x.id === o.id);
    if (i === -1) throw new Error('order not found');
    this.orders[i] = structuredClone(o);
  }

  async nextOrderNo(branchId: string) {
    const next = (this.counters.get(branchId) ?? 0) + 1;
    this.counters.set(branchId, next);
    return next;
  }
}
