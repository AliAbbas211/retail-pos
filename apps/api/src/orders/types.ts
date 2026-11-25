import type { OrderStatus } from '@retail-pos/core';

export type { OrderStatus };

export interface OrderLineRecord {
  productId: string;
  name: string;
  /** Selling price per unit, in paisa, snapshotted at order time. */
  unitPrice: number;
  quantity: number;
  lineTotal: number;
}

export interface OrderRecord {
  id: string;
  branchId: string;
  /** Number of the order, per branch: ORD-000001. */
  orderNo: string;
  /** Id generated on the device/app; makes retries safe. */
  clientId: string;
  customerId: string;
  status: OrderStatus;
  lines: OrderLineRecord[];
  itemCount: number;
  subtotal: number;
  note?: string;
  createdAt: string;
  updatedAt: string;
}

export interface OrderItemInput {
  productId: string;
  quantity: number;
}

export interface OrderInput {
  clientId: string;
  items: OrderItemInput[];
  note?: string;
}

export interface OrderRepository {
  insertOrder(o: OrderRecord): Promise<void>;
  findOrder(branchId: string, id: string): Promise<OrderRecord | undefined>;
  findOrderByClientId(branchId: string, clientId: string): Promise<OrderRecord | undefined>;
  /** Newest first. */
  listOrdersByCustomer(branchId: string, customerId: string): Promise<OrderRecord[]>;
  /** Newest first; filtered by status when given. Used by staff to work the order queue. */
  listOrders(branchId: string, status?: OrderStatus): Promise<OrderRecord[]>;
  updateOrder(o: OrderRecord): Promise<void>;
  nextOrderNo(branchId: string): Promise<number>;
}
