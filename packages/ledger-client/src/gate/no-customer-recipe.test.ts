import { describe, expect, it } from 'vitest';
import { movesCustomerBalance } from '../index.js';
import { recipeGateSamples, unsampledRecipeNames } from './recipe-gate.js';

describe('no recipe moves a customer balance', () => {
  it('every recipe is sampled, so none escapes the check below', () => {
    expect(unsampledRecipeNames()).toEqual([]);
  });

  it('no sample touches an account that belongs to a customer', () => {
    expect(recipeGateSamples().filter((s) => movesCustomerBalance(s.post.entries))).toEqual([]);
  });
});
