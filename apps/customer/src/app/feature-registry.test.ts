import { describe, expect, it } from 'vitest';
import { features } from './feature-registry';
import { matchPath } from './path-match';
import { tabSpecs } from './menus';
import { shellCopy } from './shell-copy';

describe('feature registry (UI-SPEC 3.4)', () => {
  it('keeps copy trading blocked with its real blocker, and bots live with evidence', () => {
    const rowFor = (path: string) => features.find((feature) => feature.paths.some((pattern) => matchPath(pattern, path)));
    const copy = rowFor('/trade/copy');
    expect(copy?.id).toBe('copy');
    expect(copy?.status).toBe('blocked');
    expect(copy?.reason).toMatch(/fee share/);
    expect(copy?.reason).toMatch(/countries/);
    const bots = rowFor('/trade/bots');
    expect(bots?.id).toBe('bots');
    expect(bots?.status).toBe('live');
    expect(bots?.checked).toMatch(/TRCOPY/);
    expect(rowFor('/otc/tradeInfo')?.status).toBe('blocked');
  });
});


describe('top-bar menus link rooms that open', () => {
  const { t } = shellCopy.forLocale('en');
  it('points the Trade tab at the markets list in Simple and in Pro', () => {
    expect(tabSpecs('simple').find((tab) => tab.door === 'Trade')?.href).toBe('/trade');
    expect(tabSpecs('pro').find((tab) => tab.door === 'Trade')?.href).toBe('/trade');
  });
});
