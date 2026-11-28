import { UniqueViolationError } from '../store';
import type { InMemoryJournalRepository } from '../sync/in-memory';
import type { PriceChangeRecord, ProductImage, ProductRecord, ProductRepository, StockMovementRecord } from './types';

/** Test double and local-dev store. The PostgreSQL repository implements the same interface. */
export class InMemoryProductRepository implements ProductRepository {
  private products: ProductRecord[] = [];
  private movements: StockMovementRecord[] = [];
  private priceChanges: PriceChangeRecord[] = [];
  private images = new Map<string, ProductImage>();

  constructor(private readonly journal?: InMemoryJournalRepository) {}

  snapshot() {
    return structuredClone({ p: this.products, m: this.movements, c: this.priceChanges, i: [...this.images] });
  }
  restore(s: ReturnType<InMemoryProductRepository['snapshot']>): void {
    this.products = s.p;
    this.movements = s.m;
    this.priceChanges = s.c;
    this.images = new Map(s.i);
  }

  async insertProduct(product: ProductRecord): Promise<void> {
    if (product.barcode !== undefined && this.products.some((p) => p.branchId === product.branchId && p.barcode === product.barcode)) {
      throw new UniqueViolationError('products_branch_barcode_uq');
    }
    this.products.push({ ...product });
    await this.journal?.record(product.branchId, 'PRODUCT', product.id);
  }

  async updateProduct(product: ProductRecord): Promise<void> {
    const i = this.products.findIndex((p) => p.branchId === product.branchId && p.id === product.id);
    if (i >= 0) this.products[i] = { ...product };
    await this.journal?.record(product.branchId, 'PRODUCT', product.id);
  }

  async saveImage(branchId: string, productId: string, image: ProductImage): Promise<ProductRecord | undefined> {
    const i = this.products.findIndex((p) => p.branchId === branchId && p.id === productId);
    if (i < 0) return undefined;
    this.images.set(productId, { mime: image.mime, data: Buffer.from(image.data) });
    this.products[i] = { ...this.products[i]!, imageVersion: (this.products[i]!.imageVersion ?? 0) + 1 };
    await this.journal?.record(branchId, 'PRODUCT', productId);
    return { ...this.products[i]! };
  }

  async findImage(productId: string): Promise<ProductImage | undefined> {
    const img = this.images.get(productId);
    return img && { mime: img.mime, data: Buffer.from(img.data) };
  }

  async insertPriceChange(change: PriceChangeRecord): Promise<void> {
    this.priceChanges.push({ ...change });
  }

  async listPriceChanges(branchId: string, productId: string): Promise<PriceChangeRecord[]> {
    return this.priceChanges.filter((c) => c.branchId === branchId && c.productId === productId);
  }

  async findProduct(branchId: string, id: string): Promise<ProductRecord | undefined> {
    return this.products.find((p) => p.branchId === branchId && p.id === id);
  }

  async findProductForUpdate(branchId: string, id: string): Promise<ProductRecord | undefined> {
    return this.findProduct(branchId, id);
  }

  async findByBarcode(branchId: string, barcode: string): Promise<ProductRecord | undefined> {
    return this.products.find((p) => p.branchId === branchId && p.barcode === barcode);
  }

  async listProducts(branchId: string): Promise<ProductRecord[]> {
    return this.products.filter((p) => p.branchId === branchId);
  }

  async insertMovement(movement: StockMovementRecord): Promise<void> {
    this.movements.push({ ...movement });
    await this.journal?.record(movement.branchId, 'PRODUCT', movement.productId);
  }

  async listMovements(branchId: string, productId: string): Promise<StockMovementRecord[]> {
    return this.movements.filter((m) => m.branchId === branchId && m.productId === productId);
  }

  async listAllMovements(branchId: string): Promise<StockMovementRecord[]> {
    return this.movements.filter((m) => m.branchId === branchId);
  }
}
