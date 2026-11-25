import { can, type Role } from '@retail-pos/core';
import type { ProductView } from './types';

export type ShownProduct = ProductView | Omit<ProductView, 'costPrice' | 'profitPerUnit' | 'marginPercent'>;

/** Cost, profit and margin are for managers and owners; a cashier must not learn what the shop pays. */
export function productForRole(view: ProductView, role: Role): ShownProduct {
  if (can(role, 'reports.view')) return view;
  const { costPrice: _c, profitPerUnit: _p, marginPercent: _m, ...rest } = view;
  return { ...rest, warnings: [] };
}

export type CustomerProduct = Pick<ProductView, 'id' | 'branchId' | 'name' | 'barcode' | 'unit' | 'salePrice' | 'purchaseLimit' | 'imageVersion' | 'status'>;

/** What the customer app's catalog shows: no cost/profit/margin, no reorder level, and only OK/LOW/OUT — never the exact count on the shelf. */
export function productForCustomer(view: ProductView): CustomerProduct {
  return {
    id: view.id,
    branchId: view.branchId,
    name: view.name,
    ...(view.barcode !== undefined && { barcode: view.barcode }),
    unit: view.unit,
    salePrice: view.salePrice,
    ...(view.purchaseLimit !== undefined && { purchaseLimit: view.purchaseLimit }),
    ...(view.imageVersion !== undefined && { imageVersion: view.imageVersion }),
    status: view.status,
  };
}
