import { beforeEach, describe, expect, it } from 'vitest';
import { Catalog, CatalogError, LocalCache, MemoryStore, TransportError, whatsappNumber, type NewProduct, type Requester } from '../src';

interface Sent {
  method: string;
  path: string;
  body: unknown;
}

let cache: LocalCache;
let sent: Sent[];
let reply: (s: Sent) => unknown;
let catalog: Catalog;

const requester: Requester = {
  async request(method, path, body) {
    const s = { method, path, body };
    sent.push(s);
    return reply(s);
  },
};

const cigarettes: NewProduct = { name: 'Pine Cigarettes', barcode: '88006703', unit: 'PACK', costPrice: 28000, salePrice: 32000, openingStock: 20 };
const fromServer = (b: Record<string, unknown>) => ({ id: 'srv-1', onHand: b.openingStock ?? 0, ...b });

beforeEach(async () => {
  cache = await LocalCache.load(new MemoryStore());
  sent = [];
  reply = (s) => fromServer(s.body as Record<string, unknown>);
  catalog = new Catalog(requester, cache);
});

describe('whatsappNumber', () => {
  it('turns a local 03xx number into the 92xxxxxxxxxx digits WhatsApp (wa.me) wants', () => {
    expect(whatsappNumber('0300-1111111')).toBe('923001111111');
  });

  it('accepts a number already in international form, with or without a plus', () => {
    expect(whatsappNumber('+92 300 1111111')).toBe('923001111111');
    expect(whatsappNumber('923001111111')).toBe('923001111111');
  });

  it('returns undefined for letters or a too-short/too-long number, same as normalizePhone', () => {
    expect(whatsappNumber('not a phone')).toBeUndefined();
    expect(whatsappNumber('03001')).toBeUndefined();
  });
});

describe('Catalog.createProduct', () => {
  it('sends the item to POST /products and puts the answer in the phone cache so it can be sold at once', async () => {
    const made = await catalog.createProduct(cigarettes);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ method: 'POST', path: '/products', body: { name: 'Pine Cigarettes', barcode: '88006703', unit: 'PACK', costPrice: 28000, salePrice: 32000, openingStock: 20 } });
    expect(made.id).toBe('srv-1');
    expect(cache.byBarcode('88006703')?.id).toBe('srv-1');
    expect(cache.search('pine')).toHaveLength(1);
  });

  it('trims the name and the barcode, and leaves out what was not given', async () => {
    await catalog.createProduct({ name: '  Sugar 1kg ', barcode: ' ', unit: 'KG', costPrice: 12000, salePrice: 14000 });
    expect(sent[0]?.body).toEqual({ name: 'Sugar 1kg', unit: 'KG', costPrice: 12000, salePrice: 14000 });
  });

  it('refuses an empty name, a zero sale price and negative numbers before asking the server', async () => {
    for (const bad of [{ ...cigarettes, name: '  ' }, { ...cigarettes, salePrice: 0 }, { ...cigarettes, costPrice: -1 }, { ...cigarettes, openingStock: -5 }, { ...cigarettes, salePrice: 10.5 }]) {
      await expect(catalog.createProduct(bad)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    }
    expect(sent).toHaveLength(0);
  });

  it('refuses a barcode that is not 6 to 14 digits, saying so', async () => {
    for (const bad of ['123', 'AB-12345', '12345678901234567']) {
      await expect(catalog.createProduct({ ...cigarettes, barcode: bad })).rejects.toMatchObject({ code: 'BARCODE_INVALID' });
    }
    expect(sent).toHaveLength(0);
  });

  it('refuses a barcode the phone already knows, without a round trip', async () => {
    await catalog.createProduct(cigarettes);
    await expect(catalog.createProduct({ ...cigarettes, name: 'Another' })).rejects.toMatchObject({ code: 'BARCODE_TAKEN' });
    expect(sent).toHaveLength(1);
  });

  it('says it needs the internet when the server cannot be reached, and saves nothing', async () => {
    reply = () => {
      throw new TransportError('NETWORK', 'NETWORK');
    };
    await expect(catalog.createProduct(cigarettes)).rejects.toMatchObject({ code: 'NEEDS_INTERNET' });
    expect(cache.products()).toHaveLength(0);
  });

  it('sends a purchase limit along with the item when one is given (a box/carton item with few on hand)', async () => {
    await catalog.createProduct({ ...cigarettes, purchaseLimit: { quantity: 5, period: 'PER_ORDER' } });
    expect(sent[0]?.body).toMatchObject({ purchaseLimit: { quantity: 5, period: 'PER_ORDER' } });
  });

  it('refuses a bad purchase limit before asking the server', async () => {
    await expect(catalog.createProduct({ ...cigarettes, purchaseLimit: { quantity: 0, period: 'PER_ORDER' } })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(catalog.createProduct({ ...cigarettes, purchaseLimit: { quantity: 5, period: 'WEEKLY' as never } })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it("passes on the server's own reason, e.g. a barcode another phone just used", async () => {
    reply = () => {
      throw new TransportError('BAD_REQUEST', 'BARCODE_TAKEN', 409);
    };
    const err = await catalog.createProduct(cigarettes).catch((e) => e);
    expect(err).toBeInstanceOf(CatalogError);
    expect(err.code).toBe('BARCODE_TAKEN');
  });

  it('lets a login problem through untouched so the app can ask for a new login', async () => {
    reply = () => {
      throw new TransportError('AUTH', 'AUTH', 403);
    };
    await expect(catalog.createProduct(cigarettes)).rejects.toMatchObject({ code: 'NOT_ALLOWED' });
  });
});

describe('LocalCache.upsertProduct', () => {
  it('keeps the item after a restart', async () => {
    const store = new MemoryStore();
    const c1 = await LocalCache.load(store);
    await c1.upsertProduct({ id: 'p1', name: 'Tea', unit: 'PACK', salePrice: 15000, onHand: 3 });
    const c2 = await LocalCache.load(store);
    expect(c2.product('p1')?.name).toBe('Tea');
  });
});

describe('Catalog.receiveStock', () => {
  beforeEach(async () => {
    await cache.upsertProduct({ id: 'p1', name: 'Tea', unit: 'PACK', salePrice: 15000, onHand: 3 });
  });

  it('adds the quantity on the server and shows the new stock on the phone', async () => {
    reply = () => ({ id: 'p1', name: 'Tea', unit: 'PACK', salePrice: 15000, onHand: 13 });
    const p = await catalog.receiveStock('p1', 10);
    expect(sent[0]).toMatchObject({ method: 'POST', path: '/products/p1/stock-in', body: { quantity: 10 } });
    expect(p.onHand).toBe(13);
    expect(cache.product('p1')?.onHand).toBe(13);
  });

  it('refuses zero, negative and non-numbers without asking the server', async () => {
    for (const bad of [0, -2, Number.NaN]) await expect(catalog.receiveStock('p1', bad)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(sent).toHaveLength(0);
  });

  it('needs the internet and says so', async () => {
    reply = () => {
      throw new TransportError('NETWORK', 'NETWORK');
    };
    await expect(catalog.receiveStock('p1', 5)).rejects.toMatchObject({ code: 'NEEDS_INTERNET' });
    expect(cache.product('p1')?.onHand).toBe(3);
  });
});

describe('Catalog.updateProduct', () => {
  const tea = { id: 'p1', name: 'Tapal', barcode: '12345678', unit: 'PACK', costPrice: 13800, salePrice: 15000, onHand: 48 };
  beforeEach(async () => {
    await cache.upsertProduct(tea);
    await cache.upsertProduct({ id: 'p2', name: 'Soap', barcode: '99999999', unit: 'PIECE', costPrice: 7000, salePrice: 8500, onHand: 9 });
  });

  /** Like the real server: remembers each change and answers with the whole item. */
  const serverKeeping = () => {
    let now: Record<string, unknown> = { ...tea };
    reply = (s) => (now = { ...now, ...(s.body as object) });
  };

  it('sends a changed name and barcode to PATCH /products/:id and a changed price to /prices, then shows the result at once', async () => {
    serverKeeping();
    const made = await catalog.updateProduct('p1', { name: ' Tapal Danedar ', barcode: '55555555', salePrice: 16000, costPrice: 14000 });
    expect(sent.map((s) => [s.method, s.path])).toEqual([['PATCH', '/products/p1'], ['PATCH', '/products/p1/prices']]);
    expect(sent[0]?.body).toEqual({ name: 'Tapal Danedar', barcode: '55555555' });
    expect(sent[1]?.body).toEqual({ costPrice: 14000, salePrice: 16000 });
    expect(made.salePrice).toBe(16000);
    expect(cache.byBarcode('55555555')?.id).toBe('p1');
    expect(cache.search('danedar')).toHaveLength(1);
  });

  it('only sends what really changed, and sends nothing when nothing did', async () => {
    serverKeeping();
    await catalog.updateProduct('p1', { name: 'Tapal', salePrice: 16000 });
    expect(sent.map((s) => s.path)).toEqual(['/products/p1/prices']);
    expect(sent[0]?.body).toEqual({ salePrice: 16000 });
    sent = [];
    const same = await catalog.updateProduct('p1', { name: 'Tapal', barcode: '12345678', salePrice: 16000 });
    expect(sent).toHaveLength(0);
    expect(same.id).toBe('p1');
  });

  it('removes a barcode when it is cleared', async () => {
    reply = () => ({ ...tea, barcode: undefined });
    await catalog.updateProduct('p1', { barcode: '' });
    expect(sent[0]?.body).toEqual({ barcode: '' });
  });

  it('refuses bad input before asking the server', async () => {
    for (const bad of [{ name: '  ' }, { salePrice: 0 }, { salePrice: 10.5 }, { costPrice: -1 }]) {
      await expect(catalog.updateProduct('p1', bad)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    }
    await expect(catalog.updateProduct('p1', { barcode: '12ab' })).rejects.toMatchObject({ code: 'BARCODE_INVALID' });
    await expect(catalog.updateProduct('p1', { barcode: '99999999' })).rejects.toMatchObject({ code: 'BARCODE_TAKEN' });
    await expect(catalog.updateProduct('nope', { name: 'X' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(sent).toHaveLength(0);
  });

  it('turns server answers into friendly errors', async () => {
    reply = () => { throw new TransportError('NETWORK', 'down'); };
    await expect(catalog.updateProduct('p1', { name: 'X' })).rejects.toMatchObject({ code: 'NEEDS_INTERNET' });
    reply = () => { throw new TransportError('AUTH', 'no', 403); };
    await expect(catalog.updateProduct('p1', { name: 'X' })).rejects.toMatchObject({ code: 'NOT_ALLOWED' });
    reply = () => { throw new TransportError('BAD_REQUEST', 'BARCODE_TAKEN'); };
    await expect(catalog.updateProduct('p1', { barcode: '77777777' })).rejects.toMatchObject({ code: 'BARCODE_TAKEN' });
  });
});

describe('Catalog.setPurchaseLimit', () => {
  const box = { id: 'p1', name: 'Ghee Carton (12 tins)', unit: 'CARTON', costPrice: 500000, salePrice: 560000, onHand: 4 };
  beforeEach(async () => {
    await cache.upsertProduct(box);
  });

  it('PUTs the new limit and shows the result at once (the shop only has a few cartons)', async () => {
    reply = () => ({ ...box, purchaseLimit: { quantity: 5, period: 'PER_ORDER' } });
    const made = await catalog.setPurchaseLimit('p1', { quantity: 5, period: 'PER_ORDER' });
    expect(sent).toEqual([{ method: 'PUT', path: '/products/p1/purchase-limit', body: { quantity: 5, period: 'PER_ORDER' } }]);
    expect(made.purchaseLimit).toEqual({ quantity: 5, period: 'PER_ORDER' });
    expect(cache.products().find((p) => p.id === 'p1')?.purchaseLimit).toEqual({ quantity: 5, period: 'PER_ORDER' });
  });

  it('DELETEs to remove the limit, with no body', async () => {
    reply = () => ({ ...box });
    await catalog.setPurchaseLimit('p1', null);
    expect(sent).toEqual([{ method: 'DELETE', path: '/products/p1/purchase-limit', body: undefined }]);
  });

  it('refuses an unknown item or a bad limit before asking the server', async () => {
    await expect(catalog.setPurchaseLimit('nope', { quantity: 5, period: 'PER_ORDER' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(catalog.setPurchaseLimit('p1', { quantity: -1, period: 'PER_ORDER' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(sent).toHaveLength(0);
  });

  it('turns server answers into friendly errors', async () => {
    reply = () => { throw new TransportError('NETWORK', 'down'); };
    await expect(catalog.setPurchaseLimit('p1', { quantity: 5, period: 'PER_ORDER' })).rejects.toMatchObject({ code: 'NEEDS_INTERNET' });
    reply = () => { throw new TransportError('AUTH', 'no', 403); };
    await expect(catalog.setPurchaseLimit('p1', { quantity: 5, period: 'PER_ORDER' })).rejects.toMatchObject({ code: 'NOT_ALLOWED' });
  });
});

describe('Catalog pictures', () => {
  const tea = { id: 'p1', name: 'Tapal', barcode: '12345678', unit: 'PACK', costPrice: 13800, salePrice: 15000, onHand: 48 };
  beforeEach(async () => {
    await cache.upsertProduct(tea);
  });

  it('sends the picture with PUT and shows the new version at once', async () => {
    reply = () => ({ ...tea, imageVersion: 1 });
    const made = await catalog.setImage('p1', { mime: 'image/jpeg', base64: 'AAAA' });
    expect(sent).toEqual([{ method: 'PUT', path: '/products/p1/image', body: { mime: 'image/jpeg', data: 'AAAA' } }]);
    expect(made.imageVersion).toBe(1);
    expect(cache.product('p1')?.imageVersion).toBe(1);
  });

  it('refuses an empty picture or one that is not jpeg/png/webp, and an unknown item, before asking the server', async () => {
    await expect(catalog.setImage('p1', { mime: 'image/jpeg', base64: '' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(catalog.setImage('p1', { mime: 'image/gif', base64: 'AAAA' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(catalog.setImage('nope', { mime: 'image/png', base64: 'AAAA' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(sent).toHaveLength(0);
  });

  it('turns server answers into friendly errors', async () => {
    reply = () => { throw new TransportError('NETWORK', 'down'); };
    await expect(catalog.setImage('p1', { mime: 'image/png', base64: 'AAAA' })).rejects.toMatchObject({ code: 'NEEDS_INTERNET' });
    reply = () => { throw new TransportError('AUTH', 'no', 403); };
    await expect(catalog.setImage('p1', { mime: 'image/png', base64: 'AAAA' })).rejects.toMatchObject({ code: 'NOT_ALLOWED' });
  });

  it('builds the address of an item picture, new for each version, and none when the item has no picture', async () => {
    const withUrl = new Catalog({ ...requester, urlFor: (path: string) => `https://shop.test/api${path}` }, cache);
    expect(withUrl.imageUrl('p1')).toBeUndefined();
    await cache.upsertProduct({ ...tea, imageVersion: 3 });
    expect(withUrl.imageUrl('p1')).toBe('https://shop.test/api/products/p1/image?v=3');
    expect(catalog.imageUrl('p1')).toBeUndefined(); // a requester that cannot say its address
    expect(withUrl.imageUrl('missing')).toBeUndefined();
  });
});

describe('Catalog.createCustomer', () => {
  const customerFromServer = (b: Record<string, unknown>) => ({ id: 'cus-1', udhaarBalance: 0, points: 0, ...b });

  beforeEach(() => {
    reply = (s) => customerFromServer(s.body as Record<string, unknown>);
  });

  it('sends the customer to POST /customers and keeps the answer in the phone cache so a credit bill can use it at once', async () => {
    const made = await catalog.createCustomer({ name: ' Kamran Traders ', phone: '0300-1111111', creditLimit: 500000 });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ method: 'POST', path: '/customers', body: { name: 'Kamran Traders', phone: '03001111111', creditLimit: 500000 } });
    expect(made.id).toBe('cus-1');
    expect(cache.customer('cus-1')?.name).toBe('Kamran Traders');
  });

  it('writes every kind of Pakistani number one way, so the same person is never added twice', async () => {
    const asked: string[] = [];
    for (const phone of ['0300 1111111', '+92 300 1111111', '0092-300-1111111', '923001111111', '(0300) 1111111']) {
      sent = [];
      cache = await LocalCache.load(new MemoryStore());
      catalog = new Catalog(requester, cache);
      await catalog.createCustomer({ name: 'A', phone });
      asked.push((sent[0]?.body as { phone: string }).phone);
    }
    expect(asked).toEqual(Array(5).fill('03001111111'));
  });

  it('leaves out a credit limit that was not given', async () => {
    await catalog.createCustomer({ name: 'Ali', phone: '03211234567' });
    expect(sent[0]?.body).toEqual({ name: 'Ali', phone: '03211234567' });
  });

  it('refuses an empty name, a phone that is not a number and a bad credit limit before asking the server', async () => {
    const bad = [
      { name: '  ', phone: '03211234567' },
      { name: 'Ali', phone: '' },
      { name: 'Ali', phone: 'abc' },
      { name: 'Ali', phone: '12345' },
      { name: 'Ali', phone: '03211234567', creditLimit: -1 },
      { name: 'Ali', phone: '03211234567', creditLimit: 10.5 },
    ];
    for (const b of bad) await expect(catalog.createCustomer(b)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(sent).toHaveLength(0);
  });

  it('refuses a number the phone already knows (in any spelling) without a round trip, naming the customer', async () => {
    await catalog.createCustomer({ name: 'Kamran', phone: '03001111111' });
    const err = await catalog.createCustomer({ name: 'Someone else', phone: '+92 300 1111111' }).catch((e) => e);
    expect(err).toBeInstanceOf(CatalogError);
    expect(err.code).toBe('PHONE_TAKEN');
    expect(err.existing?.name).toBe('Kamran');
    expect(sent).toHaveLength(1);
  });

  it('also spots a number the server saved in another spelling (e.g. with a dash)', async () => {
    await cache.upsertCustomer({ id: 'old', name: 'Old Customer', phone: '0300-1111111', udhaarBalance: 0, points: 0 });
    await expect(catalog.createCustomer({ name: 'New', phone: '03001111111' })).rejects.toMatchObject({ code: 'PHONE_TAKEN' });
    expect(sent).toHaveLength(0);
  });

  it('says it needs the internet when the server cannot be reached, and saves nothing', async () => {
    reply = () => {
      throw new TransportError('NETWORK', 'NETWORK');
    };
    await expect(catalog.createCustomer({ name: 'Ali', phone: '03211234567' })).rejects.toMatchObject({ code: 'NEEDS_INTERNET' });
    expect(cache.customers()).toHaveLength(0);
  });

  it("passes on the server's own reasons: number taken by another phone, bad data", async () => {
    reply = () => {
      throw new TransportError('BAD_REQUEST', 'PHONE_TAKEN', 409);
    };
    await expect(catalog.createCustomer({ name: 'Ali', phone: '03211234567' })).rejects.toMatchObject({ code: 'PHONE_TAKEN' });
    reply = () => {
      throw new TransportError('BAD_REQUEST', 'VALIDATION_FAILED', 400);
    };
    await expect(catalog.createCustomer({ name: 'Ali', phone: '03211234567' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('says not allowed on a 403, and an unexpected answer is UNKNOWN', async () => {
    reply = () => {
      throw new TransportError('AUTH', 'AUTH', 403);
    };
    await expect(catalog.createCustomer({ name: 'Ali', phone: '03211234567' })).rejects.toMatchObject({ code: 'NOT_ALLOWED' });
    reply = () => ({ nothing: true });
    await expect(catalog.createCustomer({ name: 'Ali', phone: '03211234567' })).rejects.toMatchObject({ code: 'UNKNOWN' });
    expect(cache.customers()).toHaveLength(0);
  });
});

describe('LocalCache.upsertCustomer', () => {
  it('keeps the customer and survives a restart', async () => {
    const store = new MemoryStore();
    const c1 = await LocalCache.load(store);
    await c1.upsertCustomer({ id: 'c1', name: 'Ali', phone: '03211234567', udhaarBalance: 0, points: 0 });
    const c2 = await LocalCache.load(store);
    expect(c2.customer('c1')?.name).toBe('Ali');
  });
});
