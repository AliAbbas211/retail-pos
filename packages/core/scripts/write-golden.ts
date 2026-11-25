import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generate } from '../test/golden/generate';

const target = fileURLToPath(new URL('../../../apps/api-php/tests/golden/core.json', import.meta.url));
mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, JSON.stringify(generate(), null, 0) + '\n');
console.log(`wrote ${target}`);
