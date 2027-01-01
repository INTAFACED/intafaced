// @vitest-environment happy-dom
import { act, type JSX } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it } from 'vitest';
import type { Known, Plug } from '../plug.ts';
import { useAgainOnce, worstOf, type Lost } from './again.ts';
import { still } from './known.ts';
import { askedReplay, endReplay } from './replay-of.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const MINUTE = 60_000;
const ago = (minutes: number): number => Date.now() - minutes * MINUTE;
const lost = (market: string, result: string, opened: number, closed: number): Lost => ({
  market,
  result,
  openedAt: ago(opened),
  closedAt: ago(closed),
});
afterEach(endReplay);

// Catches: a morning that offers a win, a trade from before they left, one too fresh to play, or a smaller loss than the one that hurt.
it('is the largest loss of that time that can be played', () => {
  const night = lost('SOL-PERP', '-36.49', 500, 480),
    all = [
      night,
      lost('ETH-PERP', '-7.25', 400, 300),
      lost('BTC-PERP', '63.37', 400, 300),
      lost('BTC-PERP', '-900', 900, 800),
      lost('ETH-PERP', '-500', 8, 1),
    ];
  expect(worstOf(all, ago(600), ago(0))).toBe(night);
  expect(worstOf(all, ago(290), ago(0))).toBe(null);
  expect(worstOf(null, 0, ago(0))).toBe(null);
});

// Catches: the same question every morning about a loss they have lived again already, and one asked before that is known.
it('asks once, leads to that very trade, and waits until it knows what was lived', async () => {
  let now: Known<readonly string[]> = { is: 'loading' };
  const on = new Set<() => void>(),
    plug = {
      mode: 'practice',
      replay: { ownAccount: {}, ownOwner: still({ is: 'known', value: { address: '0x1' }, at: 0 }) },
      kept: () => ({
        read: () => now,
        watch: (f: () => void) => {
          on.add(f);
          return () => void on.delete(f);
        },
        set: (value: readonly string[]) => {
          now = { is: 'known', value, at: 0 };
          on.forEach((f) => f());
        },
      }),
    } as object as Plug,
    trade = lost('SOL-PERP', '-36.49', 500, 480);
  let again: (() => void) | null = null,
    went = 0;
  const Shows = (): JSX.Element => {
    again = useAgainOnce(plug, trade, () => (went += 1));
    return <i />;
  };
  const root = createRoot(document.createElement('div'));
  await act(async () => root.render(<Shows />));
  expect(again).toBe(null);
  await act(async () => {
    now = { is: 'known', value: [], at: 0 };
    on.forEach((f) => f());
  });
  await act(async () => again!());
  expect([went, askedReplay()?.market, askedReplay()?.openedAt]).toEqual([1, 'SOL-PERP', trade.openedAt]);
  expect(again).toBe(null);
});

// Catches: the desk, which stays as it was behind Home, asking again about the loss they have just played from Home.
it('is over on every screen at once', async () => {
  const keeps = () => {
      // As in the browser: each reader has a memory of its own, and hears nothing of another's.
      let now: Known<readonly string[]> = { is: 'known', value: [], at: 0 };
      const on = new Set<() => void>();
      return {
        read: () => now,
        watch: (f: () => void) => {
          on.add(f);
          return () => void on.delete(f);
        },
        set: (value: readonly string[]) => {
          now = { is: 'known', value, at: 0 };
          on.forEach((f) => f());
        },
      };
    },
    plug = {
      mode: 'practice',
      replay: { ownAccount: {}, ownOwner: still({ is: 'known', value: { address: '0x1' }, at: 0 }) },
      kept: keeps,
    } as object as Plug,
    trade = lost('SOL-PERP', '-36.49', 500, 480),
    asks: Record<string, (() => void) | null> = {};
  const Shows = ({ on }: { on: string }): JSX.Element => {
    asks[on] = useAgainOnce(plug, trade, () => {});
    return <i />;
  };
  await act(async () =>
    createRoot(document.createElement('div')).render(
      <>
        <Shows on="Home" />
        <Shows on="desk" />
      </>,
    ),
  );
  expect([!!asks['Home'], !!asks['desk']]).toEqual([true, true]);
  await act(async () => asks['Home']!());
  expect([asks['Home'], asks['desk']]).toEqual([null, null]);
});
