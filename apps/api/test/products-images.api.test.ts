import { beforeEach, describe, expect, it } from 'vitest';
import { rs } from '@retail-pos/core';
import { buildTestApp, type TestContext } from './helpers';

/** A picture for an item: set by owner/manager, shown to everyone (the phone, and later the customer app). Runs on both backends. */
let ctx: TestContext;
let owner: { authorization: string };
let manager: { authorization: string };
let cashier: { authorization: string };
let productId: string;

const jpeg = (extra = 'first') => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.from(`JFIF-${extra}`), Buffer.from([0xff, 0xd9])]);
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('IHDR-test')]);
const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.from([4, 0, 0, 0]), Buffer.from('WEBPVP8 ')]);

const put = (id: string, headers: { authorization: string }, mime: string, bytes: Buffer) =>
  ctx.app.inject({ method: 'PUT', url: `/products/${id}/image`, headers, payload: { mime, data: bytes.toString('base64') } });
const get = (id: string, headers: { authorization: string } = {} as never) => ctx.app.inject({ method: 'GET', url: `/products/${id}/image`, headers });

beforeEach(async () => {
  ctx = await buildTestApp();
  [owner, manager, cashier] = await Promise.all([ctx.as('owner'), ctx.as('manager'), ctx.as('cashier')]);
  productId = (await ctx.app.inject({ method: 'POST', url: '/products', headers: owner, payload: { name: 'Pine', unit: 'PACK', costPrice: rs(280), salePrice: rs(320), openingStock: 5 } })).json().id;
});

describe('item pictures', () => {
  it('saves a picture, counts its version, and shows the version on the item', async () => {
    expect((await ctx.app.inject({ method: 'GET', url: `/products/${productId}`, headers: owner })).json().imageVersion).toBeUndefined();
    const saved = await put(productId, owner, 'image/jpeg', jpeg());
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toMatchObject({ id: productId, name: 'Pine', imageVersion: 1, onHand: 5 });
    expect((await ctx.app.inject({ method: 'GET', url: `/products/${productId}`, headers: owner })).json().imageVersion).toBe(1);
  });

  it('gives the picture back to anyone, without logging in, as the same bytes with its own type', async () => {
    await put(productId, manager, 'image/png', png);
    const res = await get(productId);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('image/png');
    expect(res.headers['cache-control']).toContain('max-age');
    expect(Buffer.compare(res.rawPayload, png)).toBe(0);
  });

  it('replaces the picture and moves the version on; other formats are fine too', async () => {
    await put(productId, owner, 'image/jpeg', jpeg('first'));
    const second = await put(productId, owner, 'image/webp', webp);
    expect(second.json().imageVersion).toBe(2);
    const res = await get(productId);
    expect(res.headers['content-type']).toContain('image/webp');
    expect(Buffer.compare(res.rawPayload, webp)).toBe(0);
  });

  it('reaches other phones through sync, because the item changed', async () => {
    const before = (await ctx.app.inject({ method: 'GET', url: '/sync/pull', headers: owner })).json();
    await put(productId, owner, 'image/jpeg', jpeg());
    const after = (await ctx.app.inject({ method: 'GET', url: `/sync/pull?since=${before.cursor}`, headers: owner })).json();
    expect(after.products.find((p: { id: string }) => p.id === productId)).toMatchObject({ imageVersion: 1 });
  });

  it('is only for owner and manager', async () => {
    expect((await put(productId, cashier, 'image/jpeg', jpeg())).statusCode).toBe(403);
    expect((await ctx.app.inject({ method: 'PUT', url: `/products/${productId}/image`, payload: { mime: 'image/jpeg', data: jpeg().toString('base64') } })).statusCode).toBe(401);
    expect((await get(productId)).statusCode).toBe(404);
  });

  it('refuses what is not a real small picture', async () => {
    expect((await put(productId, owner, 'text/html', jpeg())).statusCode).toBe(400);
    expect((await put(productId, owner, 'image/jpeg', Buffer.from('<script>alert(1)</script>'))).statusCode).toBe(400);
    expect((await put(productId, owner, 'image/png', jpeg())).statusCode).toBe(400);
    expect((await put(productId, owner, 'image/jpeg', Buffer.alloc(0))).statusCode).toBe(400);
    const huge = Buffer.concat([jpeg(), Buffer.alloc(400 * 1024)]);
    expect((await put(productId, owner, 'image/jpeg', huge)).statusCode).toBe(400);
    expect((await ctx.app.inject({ method: 'PUT', url: `/products/${productId}/image`, headers: owner, payload: { mime: 'image/jpeg', data: '%%%not-base64%%%' } })).statusCode).toBe(400);
    expect((await ctx.app.inject({ method: 'GET', url: `/products/${productId}`, headers: owner })).json().imageVersion).toBeUndefined();
  });

  it('says not found for an unknown item, and for an item with no picture yet', async () => {
    const nobody = '00000000-0000-4000-8000-000000000000';
    expect((await put(nobody, owner, 'image/jpeg', jpeg())).statusCode).toBe(404);
    expect((await get(nobody)).statusCode).toBe(404);
    expect((await get(productId)).statusCode).toBe(404);
  });

  it("will not let another shop's owner change the picture", async () => {
    const other = await ctx.as('otherBranchOwner');
    expect((await put(productId, other, 'image/jpeg', jpeg())).statusCode).toBe(404);
  });

  it('keeps the picture when the name, barcode or price is corrected', async () => {
    await put(productId, owner, 'image/jpeg', jpeg());
    await ctx.app.inject({ method: 'PATCH', url: `/products/${productId}`, headers: owner, payload: { name: 'Pine Gold', barcode: '88006703' } });
    await ctx.app.inject({ method: 'PATCH', url: `/products/${productId}/prices`, headers: owner, payload: { salePrice: rs(330) } });
    const view = (await ctx.app.inject({ method: 'GET', url: `/products/${productId}`, headers: owner })).json();
    expect(view).toMatchObject({ name: 'Pine Gold', imageVersion: 1 });
    expect((await get(productId)).statusCode).toBe(200);
  });
});
