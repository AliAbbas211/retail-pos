import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { generate } from './golden/generate';

const file = fileURLToPath(new URL('../../../apps/api-php/tests/golden/core.json', import.meta.url));

describe('golden vectors for the PHP backend', () => {
  it('the saved file matches what the TypeScript core gives today (run `npm run golden -w @retail-pos/core` after changing a rule)', () => {
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    expect(JSON.parse(JSON.stringify(generate()))).toEqual(saved);
  });

  it('covers real variety, not just a few cases', () => {
    const g = generate() as { sales: Array<{ out: unknown }>; percentOf: unknown[] };
    expect(g.sales.length).toBeGreaterThan(400);
    expect(g.sales.filter((s) => s.out === null).length).toBeGreaterThan(3);
    expect(g.sales.filter((s) => s.out !== null).length).toBeGreaterThan(350);
    expect(g.percentOf.length).toBeGreaterThan(300);
  });
});
