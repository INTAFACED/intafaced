import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === '.next' || e.name === 'dist') continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

describe('the founder console never reaches the lit kit', () => {
  it('no file in apps/admin imports @intafaced/ui/lit', () => {
    const admin = join(here, '../../../../apps/admin');
    const hits = walk(admin).filter(
      (f) => /\.(tsx?|css|mjs|js)$/.test(f) && /@intafaced\/ui\/lit|ui\/src\/lit/.test(readFileSync(f, 'utf8')),
    );
    expect(hits).toEqual([]);
  });
});
