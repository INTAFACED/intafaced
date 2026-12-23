import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { RECIPE_SOCKETS } from './live-path-inventory.js';

describe('recipes registry', () => {
  it('RECIPES.md states the chargeback four and the market fees as unwired, as the inventory does', () => {
    const recipesDir = dirname(fileURLToPath(import.meta.url));
    const md = readFileSync(join(recipesDir, '..', '..', 'RECIPES.md'), 'utf8');

    for (const name of ['chargebackOpen', 'chargebackShortfall', 'chargebackWon', 'chargebackShortfallRecovered'] as const) {
      expect(Object.keys(RECIPE_SOCKETS)).toContain(name);
    }

    const closure = md.split('\n').find((line) => line.includes('D26-P2-11 live-path closure'));
    expect(closure).toMatch(/every registry key is `live` \(production caller\) or an explicit §13 socket/);
    expect(closure).not.toMatch(/chargeback/);

    const sourceRow = md.split('\n').find((line) => line.includes('`src/recipes/chargeback.ts`'));
    expect(sourceRow).toMatch(/§13 unwired/);
    expect(sourceRow).not.toMatch(/live|chargeback-ledger\.ts/);

    const note = md.split('\n').find((line) => line.startsWith('- **Chargeback**'));
    expect(note).toMatch(/§13 unwired/);
    expect(note).not.toMatch(/are live|chargeback-ledger\.ts/);

    expect(md).not.toMatch(/not a §13 socket/);
    const market = md.split('\n').find((line) => line.includes('**Market listing / premium fees**'));
    expect(market).toMatch(/§13 unwired \(D26-P1-M2\)/);
  });
});
