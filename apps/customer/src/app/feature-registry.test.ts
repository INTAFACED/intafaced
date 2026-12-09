import { describe, expect, it } from 'vitest';
import { tabSpecs } from './menus';
import { shellCopy } from './shell-copy';

describe('top-bar menus link rooms that open', () => {
  const { t } = shellCopy.forLocale('en');
  it('points the Trade tab at the markets list in Simple and in Pro', () => {
    expect(tabSpecs('simple').find((tab) => tab.door === 'Trade')?.href).toBe('/trade');
    expect(tabSpecs('pro').find((tab) => tab.door === 'Trade')?.href).toBe('/trade');
  });
});
