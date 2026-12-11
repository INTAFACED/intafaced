import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { DeskPanel, DeskWorkspaceV2 } from '@intafaced/contracts/desk-layouts-preferences';

/** The desk's layout rules, wherever the desk keeps them (they moved from screens/trade to features/trade/screen). */
const modules = import.meta.glob<{ stackOf: (desk: DeskWorkspaceV2, stepFirst?: boolean) => DeskPanel[] }>(
  ['./layouts.ts', '../../../../screens/trade/perps/layouts.ts'],
  { eager: true },
);
const { stackOf } = Object.values(modules)[0]!;

const TYPES = ['chart', 'account', 'positions', 'orders', 'order-entry', 'watchlist', 'pnl', 'depth', 'tape', 'scanner'] as const;

/** A desk of 2 to 8 panels, at least one chart and one account among them, each at any place on the grid. */
const desk = fc
  .array(
    fc.record({
      type: fc.constantFrom(...TYPES),
      x: fc.integer({ min: 0, max: 23 }),
      y: fc.integer({ min: 0, max: 47 }),
    }),
    { minLength: 0, maxLength: 6 },
  )
  .chain((rest) =>
    fc.shuffledSubarray([{ type: 'chart' as const, x: 0, y: 0 }, { type: 'account' as const, x: 0, y: 0 }, ...rest], {
      minLength: rest.length + 2,
      maxLength: rest.length + 2,
    }),
  )
  .chain((all) =>
    fc.tuple(
      fc.constant(all),
      fc.array(fc.tuple(fc.integer({ min: 0, max: 23 }), fc.integer({ min: 0, max: 47 })), { minLength: 2, maxLength: 2 }),
    ),
  )
  .map(([all, [[cx, cy], [ax, ay]]]): DeskWorkspaceV2 => {
    let charts = 0;
    let accounts = 0;
    const panels = all.map((one, at): DeskPanel => {
      // The two panels the desk is sure to hold take places of their own too.
      const place =
        one.type === 'chart' && charts++ === 0 ? [cx, cy] : one.type === 'account' && accounts++ === 0 ? [ax, ay] : [one.x, one.y];
      return { id: `p${at}`, type: one.type, settings: {}, grid: { x: place[0]!, y: place[1]!, w: 1, h: 1 } };
    });
    return { version: 2, panels } as unknown as DeskWorkspaceV2;
  });

describe('the phone stack keeps the next step in the first screen', () => {
  // Catches: the phone stack drawn in the trader's order for a person who still has to verify or make a wallet, so the
  // account panel's step key falls below the chart, positions and ticket, off the first screen; types and lint can't see
  // an order, and the example cases check only the Trade preset's own panel places.
  it('with a step first: the chart, then the account, then every other panel in its usual order, none lost', () => {
    fc.assert(
      fc.property(desk, (one) => {
        const chart = one.panels.find((panel) => panel.type === 'chart')!;
        const account = one.panels.find((panel) => panel.type === 'account')!;
        const stepped = stackOf(one, true);
        const usual = stackOf(one, false);
        expect(stepped.slice(0, 2).map((panel) => panel.id)).toEqual([chart.id, account.id]);
        const rest = (stack: DeskPanel[]) => stack.filter((panel) => panel !== chart && panel !== account).map((panel) => panel.id);
        expect(rest(stepped)).toEqual(rest(usual));
        expect([...stepped].map((panel) => panel.id).sort()).toEqual(one.panels.map((panel) => panel.id).sort());
      }),
      // A seed of its own: fast-check's default seed reads the clock.
      { includeErrorInReport: true, seed: Math.floor(Math.random() * 0x7fffffff) },
    );
  });
});
