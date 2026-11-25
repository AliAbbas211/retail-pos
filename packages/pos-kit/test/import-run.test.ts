import { describe, expect, it } from 'vitest';
import { TransportError, type NewProduct } from '@retail-pos/sync-client';
import { runImport, type ImportApi } from '../src';

const item = (name: string, barcode?: string): NewProduct => ({ name, ...(barcode && { barcode }), unit: 'PIECE', costPrice: 100, salePrice: 200 });

function fakeApi(over: Partial<ImportApi> = {}) {
  const created: NewProduct[] = [];
  const api: ImportApi = {
    listExisting: async () => [],
    create: async (i) => {
      created.push(i);
    },
    ...over,
  };
  return { api, created };
}
const quick = { concurrency: 3, retryDelayMs: 0 };

describe('runImport', () => {
  it('creates every new item', async () => {
    const { api, created } = fakeApi();
    const r = await runImport([item('A', '1'), item('B', '2'), item('C')], api, quick);
    expect(created.map((c) => c.name).sort()).toEqual(['A', 'B', 'C']);
    expect(r).toMatchObject({ created: 3, alreadyThere: 0, failed: [] });
  });

  it('leaves out items the shop already has: same barcode, or no barcode and the same name', async () => {
    const { api, created } = fakeApi({ listExisting: async () => [{ name: 'Old name', barcode: '1' }, { name: 'Tea' }] });
    const r = await runImport([item('Renamed', '1'), item('tea'), item('Tea', '9'), item('New')], api, quick);
    expect(created.map((c) => c.name).sort()).toEqual(['New', 'Tea']);
    expect(r).toMatchObject({ created: 2, alreadyThere: 2 });
  });

  it('counts a barcode the server says is taken as already there, not as a failure', async () => {
    const { api } = fakeApi({
      create: async () => {
        throw new TransportError('BAD_REQUEST', 'BARCODE_TAKEN', 409);
      },
    });
    const r = await runImport([item('A', '1')], api, quick);
    expect(r).toMatchObject({ created: 0, alreadyThere: 1, failed: [] });
  });

  it('tries again when the internet blips, and gives up on an item after 3 tries without stopping the others', async () => {
    let calls = 0;
    const created: NewProduct[] = [];
    const { api } = fakeApi({
      create: async (i) => {
        if (i.name === 'Flaky' && ++calls < 3) throw new TransportError('NETWORK', 'NETWORK');
        if (i.name === 'Dead') throw new TransportError('NETWORK', 'NETWORK');
        created.push(i);
      },
    });
    const r = await runImport([item('Flaky'), item('Dead'), item('Fine')], api, quick);
    expect(created.map((c) => c.name).sort()).toEqual(['Fine', 'Flaky']);
    expect(r.created).toBe(2);
    expect(r.failed).toEqual([{ name: 'Dead', reason: 'NETWORK' }]);
  });

  it('stops everything when the login is refused', async () => {
    const { api } = fakeApi({
      create: async () => {
        throw new TransportError('AUTH', 'AUTH', 401);
      },
    });
    await expect(runImport([item('A'), item('B')], api, quick)).rejects.toMatchObject({ kind: 'AUTH' });
  });

  it('reports progress', async () => {
    const { api } = fakeApi();
    const seen: number[] = [];
    await runImport([item('A'), item('B'), item('C'), item('D')], api, { ...quick, onProgress: (done) => seen.push(done) });
    expect(seen[seen.length - 1]).toBe(4);
  });

  it('refuses two items with the same name and no barcode only once each time it runs (no doubles within the file)', async () => {
    const { api, created } = fakeApi();
    await runImport([item('Same'), item('Same')], api, quick);
    expect(created).toHaveLength(1);
  });
});
