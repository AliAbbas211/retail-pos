import { randomUUID } from 'node:crypto';
import {
  isLooseUnit,
  stockOnHand,
  stockStatus,
  unitProfit,
  validateProductInput,
  type ProductInput,
} from '@retail-pos/core';
import { UniqueViolationError, type Repos, type UnitOfWork } from '../store';
import type {
  PriceChangeRecord,
  ProductRecord,
  ProductView,
  PurchaseLimit,
  StockMovementKind,
  StockMovementRecord,
  StockReason,
  StockStatus,
} from './types';

export const MAX_IMAGE_BYTES = 300 * 1024;

/** The first bytes say what a file really is; the stated type must agree, so a page or script cannot pass as a picture. */
export function isPicture(mime: string, data: Buffer): boolean {
  if (data.length < 12 || data.length > MAX_IMAGE_BYTES) return false;
  if (mime === 'image/jpeg') return data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
  if (mime === 'image/png') return data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (mime === 'image/webp') return data.subarray(0, 4).toString('latin1') === 'RIFF' && data.subarray(8, 12).toString('latin1') === 'WEBP';
  return false;
}

export type ProductErrorCode =
  | 'VALIDATION_FAILED'
  | 'BARCODE_TAKEN'
  | 'NOT_FOUND'
  | 'QUANTITY_INVALID'
  | 'INSUFFICIENT_STOCK';

export class ProductError extends Error {
  constructor(
    public readonly code: ProductErrorCode,
    public readonly details: string[] = [],
  ) {
    super(code);
    this.name = 'ProductError';
  }
}

export interface ListFilter {
  search?: string;
  status?: StockStatus;
}

export class ProductService {
  constructor(private readonly uow: UnitOfWork) {}

  async createProduct(branchId: string, input: ProductInput): Promise<ProductView> {
    const check = validateProductInput(input);
    if (!check.valid) throw new ProductError('VALIDATION_FAILED', check.errors);

    try {
      return await this.uow.run(async (r) => {
        if (input.barcode !== undefined && (await r.products.findByBarcode(branchId, input.barcode))) {
          throw new ProductError('BARCODE_TAKEN');
        }

        const record: ProductRecord = {
          id: randomUUID(),
          branchId,
          name: input.name.trim(),
          ...(input.barcode !== undefined && { barcode: input.barcode }),
          unit: input.unit,
          costPrice: input.costPrice,
          salePrice: input.salePrice,
          ...(input.reorderLevel !== undefined && { reorderLevel: input.reorderLevel }),
          ...(input.purchaseLimit !== undefined && { purchaseLimit: input.purchaseLimit }),
          createdAt: new Date().toISOString(),
        };
        await r.products.insertProduct(record);

        if (input.openingStock !== undefined && input.openingStock > 0) {
          await this.addMovement(r, record, input.openingStock, 'OPENING');
        }
        return this.view(r, record, check.warnings);
      });
    } catch (err) {
      // Two people adding the same barcode at the same moment: the database refuses the second.
      if (err instanceof UniqueViolationError && err.constraint === 'products_branch_barcode_uq') throw new ProductError('BARCODE_TAKEN');
      throw err;
    }
  }

  async getProduct(branchId: string, id: string): Promise<ProductView> {
    return this.uow.run(async (r) => this.view(r, await this.mustFind(r, branchId, id)));
  }

  async listProducts(branchId: string, filter: ListFilter): Promise<ProductView[]> {
    return this.uow.run(async (r) => {
      const [products, movements] = await Promise.all([r.products.listProducts(branchId), r.products.listAllMovements(branchId)]);
      const search = filter.search?.trim().toLowerCase();

      const views = products
        .filter((p) => !search || p.name.toLowerCase().includes(search) || p.barcode === filter.search?.trim())
        .map((p) => this.toView(p, movements.filter((m) => m.productId === p.id)))
        .filter((v) => !filter.status || v.status === filter.status);

      return views.sort((a, b) => a.name.localeCompare(b.name));
    });
  }

  /** Products by id (all of them when `ids` is not given), with stock; used by sync pull. */
  async viewsOf(branchId: string, ids?: string[]): Promise<ProductView[]> {
    return this.uow.run(async (r) => {
      if (ids) {
        const views: ProductView[] = [];
        for (const id of ids) {
          const product = await r.products.findProduct(branchId, id);
          if (product) views.push(this.toView(product, await r.products.listMovements(branchId, id)));
        }
        return views;
      }
      const [products, movements] = await Promise.all([r.products.listProducts(branchId), r.products.listAllMovements(branchId)]);
      const byProduct = new Map<string, StockMovementRecord[]>();
      for (const m of movements) byProduct.set(m.productId, [...(byProduct.get(m.productId) ?? []), m]);
      return products.map((p) => this.toView(p, byProduct.get(p.id) ?? []));
    });
  }

  async receiveStock(branchId: string, id: string, quantity: number): Promise<ProductView> {
    return this.uow.run(async (r) => {
      const product = await this.mustFind(r, branchId, id);
      this.assertQuantity(product, quantity);
      await this.addMovement(r, product, quantity, 'PURCHASE');
      return this.view(r, product);
    });
  }

  async removeStock(branchId: string, id: string, quantity: number, reason: StockReason): Promise<ProductView> {
    return this.uow.run(async (r) => {
      // Locked so two concurrent stock-outs for the same item can't both pass this check.
      const product = await r.products.findProductForUpdate(branchId, id);
      if (!product) throw new ProductError('NOT_FOUND');
      this.assertQuantity(product, quantity);
      const onHand = stockOnHand(await r.products.listMovements(branchId, id));
      if (quantity > onHand) throw new ProductError('INSUFFICIENT_STOCK');
      await this.addMovement(r, product, -quantity, reason);
      return this.view(r, product);
    });
  }

  /** Set, change or (with null) remove the per-customer purchase limit of an item. */
  async setPurchaseLimit(branchId: string, id: string, limit: PurchaseLimit | null): Promise<ProductView> {
    return this.uow.run(async (r) => {
      const product = await this.mustFind(r, branchId, id);
      if (limit !== null) {
        const check = validateProductInput({
          name: product.name,
          unit: product.unit,
          costPrice: product.costPrice,
          salePrice: product.salePrice,
          purchaseLimit: limit,
        });
        if (check.errors.includes('LIMIT_INVALID')) throw new ProductError('VALIDATION_FAILED', ['LIMIT_INVALID']);
      }
      const { purchaseLimit: _old, ...rest } = product;
      const updated: ProductRecord = limit === null ? rest : { ...rest, purchaseLimit: { quantity: limit.quantity, period: limit.period } };
      await r.products.updateProduct(updated);
      return this.view(r, updated);
    });
  }

  /** Keep a picture for an item. Only a real, small jpeg/png/webp is accepted (the phone shrinks photos before sending). */
  async setImage(branchId: string, id: string, mime: unknown, base64: unknown): Promise<ProductView> {
    const data = typeof base64 === 'string' && /^[A-Za-z0-9+/]*={0,2}$/.test(base64) ? Buffer.from(base64, 'base64') : undefined;
    if (typeof mime !== 'string' || !data || !isPicture(mime, data)) throw new ProductError('VALIDATION_FAILED', ['IMAGE_INVALID']);
    return this.uow.run(async (r) => {
      const saved = await r.products.saveImage(branchId, id, { mime, data });
      if (!saved) throw new ProductError('NOT_FOUND');
      return this.view(r, saved);
    });
  }

  async getImage(id: string): Promise<{ mime: string; data: Buffer }> {
    const image = await this.uow.run((r) => r.products.findImage(id));
    if (!image) throw new ProductError('NOT_FOUND');
    return image;
  }

  /** Correct the name and/or barcode. An empty barcode takes it off. Prices have their own call (they are kept in a history). */
  async updateDetails(branchId: string, id: string, changes: { name?: string; barcode?: string }): Promise<ProductView> {
    const errors: string[] = [];
    const name = changes.name?.trim();
    const barcode = changes.barcode?.trim();
    if (name === undefined && barcode === undefined) errors.push('NO_CHANGE');
    if (name !== undefined && name.length === 0) errors.push('NAME_REQUIRED');
    if (barcode && !/^[0-9]{6,14}$/.test(barcode)) errors.push('BARCODE_INVALID');
    if (errors.length > 0) throw new ProductError('VALIDATION_FAILED', errors);

    try {
      return await this.uow.run(async (r) => {
        const product = await this.mustFind(r, branchId, id);
        if (barcode) {
          const other = await r.products.findByBarcode(branchId, barcode);
          if (other && other.id !== id) throw new ProductError('BARCODE_TAKEN');
        }
        const { barcode: _old, ...rest } = product;
        const updated: ProductRecord = {
          ...rest,
          ...(name !== undefined && { name }),
          ...((barcode === undefined ? product.barcode : barcode || undefined) !== undefined && { barcode: barcode === undefined ? product.barcode! : barcode }),
        };
        await r.products.updateProduct(updated);
        return this.view(r, updated);
      });
    } catch (err) {
      if (err instanceof UniqueViolationError && err.constraint === 'products_branch_barcode_uq') throw new ProductError('BARCODE_TAKEN');
      throw err;
    }
  }

  /** Change the purchase and/or selling price at any time. Past bills keep the price they were made at. */
  async updatePrices(
    branchId: string,
    id: string,
    changes: { costPrice?: number; salePrice?: number },
    changedBy: string,
  ): Promise<ProductView> {
    return this.uow.run(async (r) => {
      const product = await this.mustFind(r, branchId, id);

      const errors: string[] = [];
      const isPaisa = (n: number) => Number.isInteger(n) && n >= 0;
      if (changes.costPrice !== undefined && !isPaisa(changes.costPrice)) errors.push('COST_INVALID');
      if (changes.salePrice !== undefined && !isPaisa(changes.salePrice)) errors.push('PRICE_INVALID');
      if (errors.length === 0) {
        const costSame = changes.costPrice === undefined || changes.costPrice === product.costPrice;
        const saleSame = changes.salePrice === undefined || changes.salePrice === product.salePrice;
        if (costSame && saleSame) errors.push('NO_CHANGE');
      }
      if (errors.length > 0) throw new ProductError('VALIDATION_FAILED', errors);

      const updated: ProductRecord = {
        ...product,
        costPrice: changes.costPrice ?? product.costPrice,
        salePrice: changes.salePrice ?? product.salePrice,
      };
      await r.products.updateProduct(updated);
      await r.products.insertPriceChange({
        id: randomUUID(),
        branchId,
        productId: id,
        oldCostPrice: product.costPrice,
        newCostPrice: updated.costPrice,
        oldSalePrice: product.salePrice,
        newSalePrice: updated.salePrice,
        changedBy,
        createdAt: new Date().toISOString(),
      });
      const warnings: ProductView['warnings'] = updated.salePrice < updated.costPrice ? ['SALE_BELOW_COST'] : [];
      return this.view(r, updated, warnings);
    });
  }

  async priceHistory(branchId: string, id: string): Promise<PriceChangeRecord[]> {
    return this.uow.run(async (r) => {
      await this.mustFind(r, branchId, id);
      return r.products.listPriceChanges(branchId, id);
    });
  }

  async stockHistory(branchId: string, id: string): Promise<StockMovementRecord[]> {
    return this.uow.run(async (r) => {
      await this.mustFind(r, branchId, id);
      return r.products.listMovements(branchId, id);
    });
  }

  private async mustFind(r: Repos, branchId: string, id: string): Promise<ProductRecord> {
    const product = await r.products.findProduct(branchId, id);
    if (!product) throw new ProductError('NOT_FOUND');
    return product;
  }

  private assertQuantity(product: ProductRecord, quantity: number): void {
    const ok =
      Number.isFinite(quantity) &&
      quantity > 0 &&
      (isLooseUnit(product.unit) || Number.isInteger(quantity));
    if (!ok) throw new ProductError('QUANTITY_INVALID');
  }

  private async addMovement(r: Repos, product: ProductRecord, quantity: number, kind: StockMovementKind): Promise<void> {
    await r.products.insertMovement({
      id: randomUUID(),
      branchId: product.branchId,
      productId: product.id,
      quantity,
      kind,
      createdAt: new Date().toISOString(),
    });
  }

  private async view(r: Repos, product: ProductRecord, warnings: ProductView['warnings'] = []): Promise<ProductView> {
    const movements = await r.products.listMovements(product.branchId, product.id);
    return this.toView(product, movements, warnings);
  }

  private toView(
    product: ProductRecord,
    movements: StockMovementRecord[],
    warnings: ProductView['warnings'] = [],
  ): ProductView {
    const onHand = stockOnHand(movements);
    const { profit, marginPercent } = unitProfit(product.costPrice, product.salePrice);
    return {
      ...product,
      onHand,
      status: stockStatus(onHand, product.reorderLevel),
      profitPerUnit: profit,
      marginPercent,
      warnings,
    };
  }
}
