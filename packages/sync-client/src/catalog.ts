import type { PurchaseLimit } from '@retail-pos/core';
import type { LocalCache } from './cache';
import { TransportError, type CustomerSnapshot, type ProductSnapshot } from './types';

export type { PurchaseLimit };

/** Anything that can make an authenticated call to the server (HttpTransport does). */
export interface Requester {
  request(method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<unknown>;
  /** The full address of a path on the server, when it can say (HttpTransport can). */
  urlFor?(path: string): string;
}

export interface PictureInput {
  mime: string;
  /** The picture's bytes as base64 (no `data:` prefix). */
  base64: string;
}

export interface NewProduct {
  name: string;
  barcode?: string;
  unit: string;
  /** Paisa. */
  costPrice: number;
  salePrice: number;
  openingStock?: number;
  reorderLevel?: number;
  /** Caps how much ONE order/day of this item a customer may take -- a box/carton item the shop
   * only has a few of, say. Left out = no cap. Can also be set or changed later with setPurchaseLimit(). */
  purchaseLimit?: PurchaseLimit;
}

export interface ProductChanges {
  name?: string;
  /** An empty string takes the barcode off the item. */
  barcode?: string;
  costPrice?: number;
  salePrice?: number;
}

export interface NewCustomer {
  name: string;
  phone: string;
  /** Paisa. Left out = no limit set. */
  creditLimit?: number;
}

/**
 * One way of writing a phone number, so 0300-1111111, +92 300 1111111 and 923001111111 are the same person.
 * Returns undefined when it cannot be a phone number (letters, or too short/long).
 */
export function normalizePhone(raw: string): string | undefined {
  const text = raw.trim();
  if (!/^[+0-9\s\-().]+$/.test(text)) return undefined;
  let digits = text.replace(/[^0-9]/g, '');
  if (digits.startsWith('0092')) digits = digits.slice(4);
  else if (digits.startsWith('92') && digits.length === 12) digits = digits.slice(2);
  else if (text.startsWith('+92')) digits = digits.slice(2);
  else if (digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length < 9 || digits.length > 14) return undefined;
  return `0${digits}`;
}

/**
 * The same phone number as digits-only international form (no "+", no leading 0), the way
 * WhatsApp's wa.me links want it: 0300-1111111 and +92 300 1111111 both become 923001111111.
 * Assumes a Pakistani number, since that is the only country this app is used in.
 */
export function whatsappNumber(raw: string): string | undefined {
  const local = normalizePhone(raw);
  return local === undefined ? undefined : `92${local.slice(1)}`;
}

export type CatalogErrorCode = 'VALIDATION_FAILED' | 'BARCODE_INVALID' | 'BARCODE_TAKEN' | 'PHONE_TAKEN' | 'NEEDS_INTERNET' | 'NOT_ALLOWED' | 'UNKNOWN';

export class CatalogError extends Error {
  constructor(
    readonly code: CatalogErrorCode,
    /** For PHONE_TAKEN: the customer who already has that number, when the phone knows who. */
    readonly existing?: CustomerSnapshot,
  ) {
    super(code);
    this.name = 'CatalogError';
  }
}

const isPaisa = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0;
const limitIsValid = (limit: PurchaseLimit | undefined): boolean =>
  limit === undefined || (Number.isFinite(limit.quantity) && limit.quantity > 0 && (limit.period === 'PER_ORDER' || limit.period === 'PER_DAY'));

/**
 * Items are created on the server (they need to be the same on every phone), so this needs the internet,
 * unlike billing. A new item lands in the phone's cache straight away so it can be sold at once.
 */
export class Catalog {
  constructor(
    private readonly api: Requester,
    private readonly cache: LocalCache,
  ) {}

  async createProduct(input: NewProduct): Promise<ProductSnapshot> {
    const name = input.name.trim();
    const barcode = input.barcode?.trim() || undefined;
    const valid =
      name.length > 0 &&
      isPaisa(input.costPrice) &&
      isPaisa(input.salePrice) &&
      input.salePrice > 0 &&
      (input.openingStock === undefined || (Number.isFinite(input.openingStock) && input.openingStock >= 0)) &&
      (input.reorderLevel === undefined || (Number.isFinite(input.reorderLevel) && input.reorderLevel >= 0)) &&
      limitIsValid(input.purchaseLimit);
    if (!valid) throw new CatalogError('VALIDATION_FAILED');
    if (barcode && !/^[0-9]{6,14}$/.test(barcode)) throw new CatalogError('BARCODE_INVALID');
    if (barcode && this.cache.byBarcode(barcode)) throw new CatalogError('BARCODE_TAKEN');

    const body = {
      name,
      ...(barcode && { barcode }),
      unit: input.unit,
      costPrice: input.costPrice,
      salePrice: input.salePrice,
      ...(input.openingStock !== undefined && { openingStock: input.openingStock }),
      ...(input.reorderLevel !== undefined && { reorderLevel: input.reorderLevel }),
      ...(input.purchaseLimit !== undefined && { purchaseLimit: input.purchaseLimit }),
    };

    const made = await this.send('/products', body);
    if (!made || typeof made.id !== 'string') throw new CatalogError('UNKNOWN');
    await this.cache.upsertProduct(made);
    return made;
  }

  /** Add a customer (for udhaar and points). Needs the internet; the cashier may do it too. */
  async createCustomer(input: NewCustomer): Promise<CustomerSnapshot> {
    const name = input.name.trim();
    const phone = normalizePhone(input.phone);
    const limitOk = input.creditLimit === undefined || (Number.isInteger(input.creditLimit) && input.creditLimit >= 0);
    if (name.length === 0 || !phone || !limitOk) throw new CatalogError('VALIDATION_FAILED');
    const known = this.cache.customers().find((c) => normalizePhone(c.phone) === phone);
    if (known) throw new CatalogError('PHONE_TAKEN', known);

    const made = await this.send<CustomerSnapshot>('/customers', { name, phone, ...(input.creditLimit !== undefined && { creditLimit: input.creditLimit }) });
    if (!made || typeof made.id !== 'string') throw new CatalogError('UNKNOWN');
    await this.cache.upsertCustomer(made);
    return made;
  }

  /** Stock that came in (a delivery, or counting the shelf): added on the server, shown on the phone at once. */
  async receiveStock(productId: string, quantity: number): Promise<ProductSnapshot> {
    if (!Number.isFinite(quantity) || quantity <= 0) throw new CatalogError('VALIDATION_FAILED');
    const made = await this.send(`/products/${productId}/stock-in`, { quantity });
    if (!made || typeof made.id !== 'string') throw new CatalogError('UNKNOWN');
    await this.cache.upsertProduct(made);
    return made;
  }

  /** Correct an item: name, barcode and prices. Only what really changed is sent. Needs the internet. */
  async updateProduct(productId: string, changes: ProductChanges): Promise<ProductSnapshot> {
    const current = this.cache.products().find((p) => p.id === productId);
    if (!current) throw new CatalogError('VALIDATION_FAILED');
    const name = changes.name?.trim();
    const barcode = changes.barcode?.trim();
    if (name !== undefined && name.length === 0) throw new CatalogError('VALIDATION_FAILED');
    if (changes.salePrice !== undefined && !(isPaisa(changes.salePrice) && changes.salePrice > 0)) throw new CatalogError('VALIDATION_FAILED');
    if (changes.costPrice !== undefined && !isPaisa(changes.costPrice)) throw new CatalogError('VALIDATION_FAILED');
    if (barcode && !/^[0-9]{6,14}$/.test(barcode)) throw new CatalogError('BARCODE_INVALID');
    if (barcode && this.cache.byBarcode(barcode)?.id !== undefined && this.cache.byBarcode(barcode)?.id !== productId) throw new CatalogError('BARCODE_TAKEN');

    const details = {
      ...(name !== undefined && name !== current.name && { name }),
      ...(barcode !== undefined && barcode !== (current.barcode ?? '') && { barcode }),
    };
    const prices = {
      ...(changes.costPrice !== undefined && changes.costPrice !== current.costPrice && { costPrice: changes.costPrice }),
      ...(changes.salePrice !== undefined && changes.salePrice !== current.salePrice && { salePrice: changes.salePrice }),
    };

    let latest: ProductSnapshot = current;
    for (const [path, body] of [[`/products/${productId}`, details], [`/products/${productId}/prices`, prices]] as const) {
      if (Object.keys(body).length === 0) continue;
      const made = await this.send(path, body, 'PATCH');
      if (!made || typeof made.id !== 'string') throw new CatalogError('UNKNOWN');
      latest = made;
      await this.cache.upsertProduct(made);
    }
    return latest;
  }

  /**
   * Caps how much of this item ONE order (or one day) may take -- for a box/carton item the shop
   * only has a few of, say "max 5 per order". Pass `null` to remove the cap. Needs the internet.
   */
  async setPurchaseLimit(productId: string, limit: PurchaseLimit | null): Promise<ProductSnapshot> {
    if (!this.cache.products().some((p) => p.id === productId)) throw new CatalogError('VALIDATION_FAILED');
    if (limit !== null && !limitIsValid(limit)) throw new CatalogError('VALIDATION_FAILED');
    const made = limit === null
      ? await this.send(`/products/${productId}/purchase-limit`, undefined, 'DELETE')
      : await this.send(`/products/${productId}/purchase-limit`, limit, 'PUT');
    if (!made || typeof made.id !== 'string') throw new CatalogError('UNKNOWN');
    await this.cache.upsertProduct(made);
    return made;
  }

  /** Give an item a picture (the phone shrinks it first). Needs the internet. */
  async setImage(productId: string, picture: PictureInput): Promise<ProductSnapshot> {
    if (!this.cache.products().some((p) => p.id === productId)) throw new CatalogError('VALIDATION_FAILED');
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(picture.mime) || picture.base64.length === 0) throw new CatalogError('VALIDATION_FAILED');
    const made = await this.send(`/products/${productId}/image`, { mime: picture.mime, data: picture.base64 }, 'PUT');
    if (!made || typeof made.id !== 'string') throw new CatalogError('UNKNOWN');
    await this.cache.upsertProduct(made);
    return made;
  }

  /** Where to load an item's picture from. A new picture has a new address, so screens never show a stale one. */
  imageUrl(productId: string): string | undefined {
    const version = this.cache.products().find((p) => p.id === productId)?.imageVersion;
    if (typeof version !== 'number' || !this.api.urlFor) return undefined;
    return this.api.urlFor(`/products/${productId}/image?v=${version}`);
  }

  private async send<T = ProductSnapshot>(path: string, body: unknown, method: 'POST' | 'PATCH' | 'PUT' | 'DELETE' = 'POST'): Promise<T> {
    try {
      return (await this.api.request(method, path, body)) as T;
    } catch (e) {
      if (e instanceof TransportError) {
        if (e.kind === 'NETWORK') throw new CatalogError('NEEDS_INTERNET');
        if (e.kind === 'AUTH' && e.status === 403) throw new CatalogError('NOT_ALLOWED');
        if (e.kind === 'BAD_REQUEST') throw new CatalogError(e.message === 'BARCODE_TAKEN' || e.message === 'PHONE_TAKEN' || e.message === 'VALIDATION_FAILED' ? e.message : 'UNKNOWN');
        if (e.kind === 'SERVER') throw new CatalogError('UNKNOWN');
      }
      throw e;
    }
  }
}
