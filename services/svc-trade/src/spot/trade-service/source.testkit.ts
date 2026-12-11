import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

function tradeServiceAreaFiles(): string[] {
  return readdirSync(here)
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && !f.endsWith('.testkit.ts'))
    .sort()
    .map((f) => join(here, f));
}

export function tradeServiceSource(): string {
  return [join(here, '..', 'trade-service.ts'), ...tradeServiceAreaFiles()].map((f) => readFileSync(f, 'utf8')).join('\n');
}
