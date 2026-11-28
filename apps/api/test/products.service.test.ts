import { beforeEach, describe, expect, it } from 'vitest';
import { rs } from '@retail-pos/core';
import { createMemoryStore } from '../src/store';
import { ProductError, ProductService } from '../src/products/service';

const BRANCH = 'branch-1';

const tapal = {
  name: 'Tapal Danedar 100gm',
  barcode: '8961001234567',
  unit: 'PACK' as const,
  costPrice: rs(138),
  salePrice: rs(150),
  openingStock: 48,
  reorderLevel: 10,
};

let service: ProductService;

beforeEach(() => {
  service = new ProductService(createMemoryStore().uow);
});

describe('createProduct', () => {
  it('saves the product and records opening stock as a stock-in movement', async () => {
    const p = await service.createProduct(BRANCH, tapal);
    expect(p.id).toBeTruthy();
    expect(p.onHand).toBe(48);
    expect(p.status).toBe('OK');
    expect(p.profitPerUnit).toBe(rs(12));
    expect(p.marginPercent).toBe(8);
  });

  it('starts at zero stock when no opening stock is given', async () => {
    const { openingStock: _o, ...noStock } = tapal;
    const p = await service.createProduct(BRANCH, noStock);
    expect(p.onHand).toBe(0);
    expect(p.status).toBe('OUT');
  });

  it('rejects invalid input with every error code', async () => {
    await expect(service.createProduct(BRANCH, { ...tapal, name: '', costPrice: -1 })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      details: expect.arrayContaining(['NAME_REQUIRED', 'COST_INVALID']),
    });
  });

  it('rejects a barcode that already exists in the same branch', async () => {
    await service.createProduct(BRANCH, tapal);
    await expect(service.createProduct(BRANCH, { ...tapal, name: 'Copy' })).rejects.toMatchObject({
      code: 'BARCODE_TAKEN',
    });
  });

  it('allows the same barcode in a different branch', async () => {
    await service.createProduct(BRANCH, tapal);
    await expect(service.createProduct('branch-2', tapal)).resolves.toBeTruthy();
  });

  it('returns the below-cost warning without blocking the save', async () => {
    const p = await service.createProduct(BRANCH, { ...tapal, salePrice: rs(100) });
    expect(p.warnings).toContain('SALE_BELOW_COST');
  });

  it('throws ProductError instances', async () => {
    await expect(service.createProduct(BRANCH, { ...tapal, name: '' })).rejects.toBeInstanceOf(ProductError);
  });
});

describe('purchaseLimit on a product', () => {
  it('is saved and shown with the product', async () => {
    const p = await service.createProduct(BRANCH, { ...tapal, purchaseLimit: { quantity: 5, period: 'PER_ORDER' } });
    expect(p.purchaseLimit).toEqual({ quantity: 5, period: 'PER_ORDER' });
    expect((await service.getProduct(BRANCH, p.id)).purchaseLimit).toEqual({ quantity: 5, period: 'PER_ORDER' });
  });

  it('is rejected when invalid', async () => {
    await expect(service.createProduct(BRANCH, { ...tapal, purchaseLimit: { quantity: 0, period: 'PER_DAY' } })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED', details: ['LIMIT_INVALID'],
    });
  });
});

describe('setPurchaseLimit (admin changes the limit any time)', () => {
  it('sets a limit on an item that had none', async () => {
    const p = await service.createProduct(BRANCH, tapal);
    const after = await service.setPurchaseLimit(BRANCH, p.id, { quantity: 5, period: 'PER_ORDER' });
    expect(after.purchaseLimit).toEqual({ quantity: 5, period: 'PER_ORDER' });
  });

  it('changes the number and the period, e.g. 5 to 3 per day', async () => {
    const p = await service.createProduct(BRANCH, { ...tapal, purchaseLimit: { quantity: 5, period: 'PER_ORDER' } });
    const after = await service.setPurchaseLimit(BRANCH, p.id, { quantity: 3, period: 'PER_DAY' });
    expect(after.purchaseLimit).toEqual({ quantity: 3, period: 'PER_DAY' });
    expect((await service.getProduct(BRANCH, p.id)).purchaseLimit).toEqual({ quantity: 3, period: 'PER_DAY' });
  });

  it('removes the limit with null', async () => {
    const p = await service.createProduct(BRANCH, { ...tapal, purchaseLimit: { quantity: 5, period: 'PER_ORDER' } });
    const after = await service.setPurchaseLimit(BRANCH, p.id, null);
    expect(after.purchaseLimit).toBeUndefined();
  });

  it('rejects zero, unknown period and a fraction on whole units', async () => {
    const p = await service.createProduct(BRANCH, tapal);
    for (const bad of [{ quantity: 0, period: 'PER_ORDER' }, { quantity: 5, period: 'PER_WEEK' }, { quantity: 2.5, period: 'PER_ORDER' }]) {
      await expect(service.setPurchaseLimit(BRANCH, p.id, bad as never)).rejects.toMatchObject({ code: 'VALIDATION_FAILED', details: ['LIMIT_INVALID'] });
    }
  });

  it('allows a fraction on loose units (kg)', async () => {
    const p = await service.createProduct(BRANCH, { ...tapal, barcode: undefined, unit: 'KG', openingStock: 10 });
    expect((await service.setPurchaseLimit(BRANCH, p.id, { quantity: 2.5, period: 'PER_ORDER' })).purchaseLimit?.quantity).toBe(2.5);
  });

  it('NOT_FOUND for another branch', async () => {
    const p = await service.createProduct(BRANCH, tapal);
    await expect(service.setPurchaseLimit('branch-2', p.id, { quantity: 5, period: 'PER_ORDER' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('updatePrices (price change at any time)', () => {
  it('changes the selling price and recalculates profit and margin', async () => {
    const p = await service.createProduct(BRANCH, tapal);
    const after = await service.updatePrices(BRANCH, p.id, { salePrice: rs(160) }, 'u1');
    expect(after).toMatchObject({ salePrice: rs(160), costPrice: rs(138), profitPerUnit: rs(22) });
    expect(after.marginPercent).toBe(13.8);
  });

  it('can change the purchase price, or both at once', async () => {
    const p = await service.createProduct(BRANCH, tapal);
    expect((await service.updatePrices(BRANCH, p.id, { costPrice: rs(140) }, 'u1')).costPrice).toBe(rs(140));
    const both = await service.updatePrices(BRANCH, p.id, { costPrice: rs(145), salePrice: rs(170) }, 'u1');
    expect([both.costPrice, both.salePrice]).toEqual([rs(145), rs(170)]);
  });

  it('keeps a history: old and new values, who changed it and when', async () => {
    const p = await service.createProduct(BRANCH, tapal);
    await service.updatePrices(BRANCH, p.id, { salePrice: rs(160) }, 'u-manager');
    await service.updatePrices(BRANCH, p.id, { salePrice: rs(155), costPrice: rs(140) }, 'u-owner');
    const history = await service.priceHistory(BRANCH, p.id);
    expect(history).toHaveLength(2);
    expect(history[0]).toMatchObject({ oldSalePrice: rs(150), newSalePrice: rs(160), oldCostPrice: rs(138), newCostPrice: rs(138), changedBy: 'u-manager' });
    expect(history[1]).toMatchObject({ oldSalePrice: rs(160), newSalePrice: rs(155), oldCostPrice: rs(138), newCostPrice: rs(140), changedBy: 'u-owner' });
  });

  it('warns when the new selling price is below cost, but still saves it', async () => {
    const p = await service.createProduct(BRANCH, tapal);
    const after = await service.updatePrices(BRANCH, p.id, { salePrice: rs(120) }, 'u1');
    expect(after.warnings).toContain('SALE_BELOW_COST');
  });

  it('rejects negative, fractional-paisa, empty and unchanged requests', async () => {
    const p = await service.createProduct(BRANCH, tapal);
    await expect(service.updatePrices(BRANCH, p.id, { salePrice: -1 }, 'u1')).rejects.toMatchObject({ code: 'VALIDATION_FAILED', details: ['PRICE_INVALID'] });
    await expect(service.updatePrices(BRANCH, p.id, { costPrice: 10.5 }, 'u1')).rejects.toMatchObject({ details: ['COST_INVALID'] });
    await expect(service.updatePrices(BRANCH, p.id, {}, 'u1')).rejects.toMatchObject({ details: ['NO_CHANGE'] });
    await expect(service.updatePrices(BRANCH, p.id, { salePrice: rs(150) }, 'u1')).rejects.toMatchObject({ details: ['NO_CHANGE'] });
    expect(await service.priceHistory(BRANCH, p.id)).toHaveLength(0);
  });

  it('NOT_FOUND for another branch', async () => {
    const p = await service.createProduct(BRANCH, tapal);
    await expect(service.updatePrices('branch-2', p.id, { salePrice: rs(160) }, 'u1')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('receiveStock and sellStock (kitna aya, kitna gaya)', () => {
  it('increases on-hand when stock comes in', async () => {
    const p = await service.createProduct(BRANCH, tapal);
    const after = await service.receiveStock(BRANCH, p.id, 20);
    expect(after.onHand).toBe(68);
  });

  it('decreases on-hand when stock goes out', async () => {
    const p = await service.createProduct(BRANCH, tapal);
    const after = await service.removeStock(BRANCH, p.id, 40, 'SALE');
    expect(after.onHand).toBe(8);
    expect(after.status).toBe('LOW');
  });

  it('flags OUT when everything is gone', async () => {
    const p = await service.createProduct(BRANCH, tapal);
    expect((await service.removeStock(BRANCH, p.id, 48, 'SALE')).status).toBe('OUT');
  });

  it('refuses to take out more than is on hand (no going negative)', async () => {
    const p = await service.createProduct(BRANCH, tapal);
    await expect(service.removeStock(BRANCH, p.id, 49, 'SALE')).rejects.toMatchObject({ code: 'INSUFFICIENT_STOCK' });
    expect((await service.getProduct(BRANCH, p.id)).onHand).toBe(48);
  });

  it('refuses a zero, negative or non-numeric quantity', async () => {
    const p = await service.createProduct(BRANCH, tapal);
    await expect(service.receiveStock(BRANCH, p.id, 0)).rejects.toMatchObject({ code: 'QUANTITY_INVALID' });
    await expect(service.receiveStock(BRANCH, p.id, -3)).rejects.toMatchObject({ code: 'QUANTITY_INVALID' });
    await expect(service.removeStock(BRANCH, p.id, Number.NaN, 'SALE')).rejects.toMatchObject({ code: 'QUANTITY_INVALID' });
  });

  it('refuses fractional quantity for whole units', async () => {
    const p = await service.createProduct(BRANCH, tapal);
    await expect(service.receiveStock(BRANCH, p.id, 1.5)).rejects.toMatchObject({ code: 'QUANTITY_INVALID' });
  });

  it('allows fractional quantity for loose units', async () => {
    const p = await service.createProduct(BRANCH, { ...tapal, barcode: undefined, unit: 'KG', openingStock: 10 });
    expect((await service.removeStock(BRANCH, p.id, 0.75, 'SALE')).onHand).toBe(9.25);
  });

  it('keeps stock history that adds up to on-hand', async () => {
    const p = await service.createProduct(BRANCH, tapal);
    await service.receiveStock(BRANCH, p.id, 20);
    await service.removeStock(BRANCH, p.id, 5, 'SALE');
    const history = await service.stockHistory(BRANCH, p.id);
    expect(history.map((m) => m.quantity)).toEqual([48, 20, -5]);
    expect(history.reduce((a, m) => a + m.quantity, 0)).toBe((await service.getProduct(BRANCH, p.id)).onHand);
  });

  it('does not let one branch touch another branch’s product', async () => {
    const p = await service.createProduct(BRANCH, tapal);
    await expect(service.receiveStock('branch-2', p.id, 5)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('listProducts', () => {
  beforeEach(async () => {
    await service.createProduct(BRANCH, tapal);
    await service.createProduct(BRANCH, { ...tapal, name: 'Daal Masoor 1kg', barcode: '8961009999991', unit: 'KG', openingStock: 6 });
    await service.createProduct(BRANCH, { ...tapal, name: 'Perfect Diapers Med', barcode: undefined, openingStock: 0 });
    await service.createProduct('branch-2', { ...tapal, name: 'Other branch item', barcode: undefined });
  });

  it('lists only this branch, sorted by name', async () => {
    const all = await service.listProducts(BRANCH, {});
    expect(all.map((p) => p.name)).toEqual(['Daal Masoor 1kg', 'Perfect Diapers Med', 'Tapal Danedar 100gm']);
  });

  it('searches by name, ignoring case', async () => {
    expect((await service.listProducts(BRANCH, { search: 'tapal' })).map((p) => p.name)).toEqual(['Tapal Danedar 100gm']);
  });

  it('finds a product by barcode', async () => {
    expect((await service.listProducts(BRANCH, { search: '8961009999991' })).map((p) => p.name)).toEqual(['Daal Masoor 1kg']);
  });

  it('filters by stock status', async () => {
    expect((await service.listProducts(BRANCH, { status: 'LOW' })).map((p) => p.name)).toEqual(['Daal Masoor 1kg']);
    expect((await service.listProducts(BRANCH, { status: 'OUT' })).map((p) => p.name)).toEqual(['Perfect Diapers Med']);
  });
});

describe('getProduct', () => {
  it('throws NOT_FOUND for an unknown id', async () => {
    await expect(service.getProduct(BRANCH, 'missing')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
