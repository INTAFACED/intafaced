import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { movesCustomerBalance } from '../index.js';
import { recipeGateSamples, unsampledRecipeNames } from './recipe-gate.js';

const inventoryPath = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..',
  '..',
  'tooling',
  'ci',
  'custody-layer-inventory.json',
);

describe('custody-layer inventory: customer-balance recipes', () => {
  it('every recipe is sampled, so none escapes the classification', () => {
    expect(unsampledRecipeNames()).toEqual([]);
  });

  it('the inventory lists exactly the recipes whose samples move a customer balance', () => {
    const customer = new Set<string>();
    for (const s of recipeGateSamples()) if (movesCustomerBalance(s.post.entries)) customer.add(s.name);
    const listed = (JSON.parse(readFileSync(inventoryPath, 'utf8')) as { customerBalanceRecipes: string[] }).customerBalanceRecipes;
    expect([...listed].sort()).toEqual([...customer].sort());
  });
});
