import type { ProductInput, ProductWarning, PurchaseLimit, StockStatus, Unit } from '@retail-pos/core';

export type { ProductInput, ProductWarning, PurchaseLimit, StockStatus, Unit };

export type StockReason = 'SALE' | 'DAMAGE' | 'ADJUSTMENT' | 'RETURN_TO_SUPPLIER';
export type StockMovementKind = 'OPENING' | 'PURCHASE' | 'RETURN' | StockReason;

export interface ProductRecord {
  id: string;
  branchId: string;
  name: string;
  barcode?: string;
  unit: Unit;
  costPrice: number;
  salePrice: number;
  reorderLevel?: number;
  /** Most one customer may buy of this item (per bill or per day). */
  purchaseLimit?: PurchaseLimit;
  /** Counts up each time the picture is replaced; absent when the item has no picture. The picture itself is kept apart. */
  imageVersion?: number;
  createdAt: string;
}

export interface ProductImage {
  mime: string;
  data: Buffer;
}

export interface PriceChangeRecord {
  id: string;
  branchId: string;
  productId: string;
  oldCostPrice: number;
  newCostPrice: number;
  oldSalePrice: number;
  newSalePrice: number;
  changedBy: string;
  createdAt: string;
}

export interface StockMovementRecord {
  id: string;
  branchId: string;
  productId: string;
  /** Positive = stock in, negative = stock out. */
  quantity: number;
  kind: StockMovementKind;
  createdAt: string;
}

export interface ProductView extends ProductRecord {
  onHand: number;
  status: StockStatus;
  profitPerUnit: number;
  marginPercent: number;
  warnings: ProductWarning[];
}

export interface ProductRepository {
  insertProduct(product: ProductRecord): Promise<void>;
  updateProduct(product: ProductRecord): Promise<void>;
  insertPriceChange(change: PriceChangeRecord): Promise<void>;
  listPriceChanges(branchId: string, productId: string): Promise<PriceChangeRecord[]>;
  findProduct(branchId: string, id: string): Promise<ProductRecord | undefined>;
  /** Same as `findProduct`, but locks the row until the surrounding transaction ends, so two
   *  concurrent stock-outs for the same item can't both pass an on-hand check (same idea as
   *  `customers.findCustomerForUpdate`). On the in-memory store (single-process tests) this is
   *  just `findProduct` — there is nothing else to lock against. */
  findProductForUpdate(branchId: string, id: string): Promise<ProductRecord | undefined>;
  findByBarcode(branchId: string, barcode: string): Promise<ProductRecord | undefined>;
  listProducts(branchId: string): Promise<ProductRecord[]>;
  insertMovement(movement: StockMovementRecord): Promise<void>;
  listMovements(branchId: string, productId: string): Promise<StockMovementRecord[]>;
  listAllMovements(branchId: string): Promise<StockMovementRecord[]>;
  /** Keep (or replace) the picture of an item and move its imageVersion on. Returns the item as it now is. */
  saveImage(branchId: string, productId: string, image: ProductImage): Promise<ProductRecord | undefined>;
  /** The picture alone, by item id (item ids are unguessable, and pictures are shown to customers too). */
  findImage(productId: string): Promise<ProductImage | undefined>;
}
