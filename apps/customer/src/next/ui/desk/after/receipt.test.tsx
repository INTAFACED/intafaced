// @vitest-environment happy-dom
import '../no-owner-stacks.testkit.ts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { Draft, Fill, Known, Live, Plug, Position, Reviewed, Who } from '../../../plug';
import type { Copied, CopyNow, CopyPart } from '../../../plug/copy';
import { Engine } from '../core';
import { isTrade, receiptWords, useKept, type Kept } from './receipt';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(some: Partial<T>): T => some as T;
const known = <T,>(value: T): Known<T> => ({ is: 'known', value, at: 1 });
function box<T>(initial: Known<T>): Live<T> & { set(next: Known<T>): void } {
  let now = initial;
  const watchers = new Set<() => void>();
  return {
    read: () => now,
    watch(onChange) {
      watchers.add(onChange);
      return () => void watchers.delete(onChange);
    },
    set(next) {
      now = next;
      for (const run of watchers) run();
    },
  };
}

const reviewed = (draft: Draft): Reviewed =>
  partial<Reviewed>({
    id: 'rev-1',
    draft,
    words: 'Close positions',
    until: 0,
    preview: partial<Reviewed['preview']>({ problems: [] }),
  });

const accepted = (parts?: Kept['out']['parts'], filled = '0', price: string | null = null): Kept['out'] => ({
  result: 'accepted',
  filled,
  price,
  orders: ['o-1'],
  protected: false,
  ...(parts !== undefined ? { parts } : {}),
});

describe('partial close-all receipt honesty', () => {
  // Catches: a close-all with refused or unanswered markets announcing "Closed all positions" or persisting when nothing closed; types allow any accepted outcome with parts.
  test('never announces full closure when any close-all part failed or went unanswered', () => {
    const allDone = accepted([
      { market: 'BTC-PERP', words: 'BTC closed', state: 'done' },
      { market: 'ETH-PERP', words: 'ETH closed', state: 'done' },
    ]);
    expect(isTrade({ do: 'close all' }, allDone)).toBe(true);
    expect(receiptWords({ do: 'close all' }, allDone)).toBe('Closed all positions');

    const partialRefused = accepted([
      { market: 'BTC-PERP', words: 'BTC closed', state: 'done' },
      { market: 'ETH-PERP', words: 'ETH refused', state: 'refused' },
    ]);
    expect(isTrade({ do: 'close all' }, partialRefused)).toBe(true);
    expect(receiptWords({ do: 'close all' }, partialRefused)).toBe('Closed 1 of 2 · 1 to check');
    expect(receiptWords({ do: 'close all', only: ['BTC-PERP', 'ETH-PERP'] }, partialRefused)).toBe('Closed 1 of 2 · 1 to check');
    expect(receiptWords({ do: 'close all', except: ['SOL-PERP'] }, partialRefused)).toBe('Closed 1 of 2 · 1 to check');

    const partialUnanswered = accepted([
      { market: 'BTC-PERP', words: 'BTC closed', state: 'done' },
      { market: 'ETH-PERP', words: 'ETH unanswered', state: 'unanswered' },
    ]);
    expect(isTrade({ do: 'close all' }, partialUnanswered)).toBe(true);
    expect(receiptWords({ do: 'close all' }, partialUnanswered)).toBe('Closed 1 of 2 · 1 to check');

    const noneDone = accepted([
      { market: 'BTC-PERP', words: 'BTC refused', state: 'refused' },
      { market: 'ETH-PERP', words: 'ETH unanswered', state: 'unanswered' },
    ]);
    expect(isTrade({ do: 'close all' }, noneDone)).toBe(false);
    expect(receiptWords({ do: 'close all' }, noneDone)).toBe('2 closes to check');

    const emptyParts = accepted([]);
    expect(isTrade({ do: 'close all' }, emptyParts)).toBe(false);
    expect(receiptWords({ do: 'close all' }, emptyParts)).toBe('');
  });
});

describe('useKept account isolation and partial receipt display', () => {
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = '<div id="root"></div>';
    root = createRoot(document.getElementById('root')!);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    localStorage.clear();
  });

  // Catches: a copied account's persisted receipt showing in the user's own account, another copy, or after sign-out, or a partial close-all displaying as fully closed; types and user-only storage miss copy and sign-out boundaries.
  test('isolates persisted receipts across copy switches and sign-out and reflects partial closes honestly', async () => {
    const who = box<Who>(known({ as: 'person', name: 'alice', blocked: null }));
    const whaleCopy: CopyNow = {
      at: 'copied',
      made: partial<Copied>({ copied: 1000, address: '0xwhale' }),
      found: null,
      asks: null,
      refused: null,
    };
    const otherCopy: CopyNow = {
      at: 'copied',
      made: partial<Copied>({ copied: 2000, address: '0xother' }),
      found: null,
      asks: null,
      refused: null,
    };
    const copyNow = box<CopyNow>(known(whaleCopy));
    const fills = box<readonly Fill[]>(known([]));
    const plug = partial<Plug>({
      mode: 'practice',
      who,
      fills,
      positions: box<readonly Position[]>(known([])),
      copy: partial<CopyPart>({ now: copyNow }),
    });

    let api!: ReturnType<typeof useKept>;
    function Probe() {
      api = useKept();
      return <output>{api.words}</output>;
    }

    await act(async () =>
      root.render(
        <Engine.Provider value={plug}>
          <Probe />
        </Engine.Provider>,
      ),
    );

    const beforeOpen = Date.now() - 60_000;
    const partialOut = accepted([
      { market: 'BTC-PERP', words: 'BTC closed', state: 'done' },
      { market: 'ETH-PERP', words: 'ETH refused', state: 'refused' },
    ]);
    await act(async () => api.keep({ at: beforeOpen, out: partialOut, sealed: reviewed({ do: 'close all' }) }));
    expect(document.querySelector('output')!.textContent).toBe('Closed 1 of 2 · 1 to check');

    // Clearing the copy back to the user's own account hides the copied account's receipt.
    await act(async () => copyNow.set(known({ at: 'none' })));
    expect(api.kept).toBeNull();
    expect(document.querySelector('output')!.textContent).toBe('');

    // Switching to another copy does not show the first copy's receipt.
    await act(async () => copyNow.set(known(otherCopy)));
    expect(api.kept).toBeNull();
    expect(document.querySelector('output')!.textContent).toBe('');

    // Returning to the original copy restores only its own receipt.
    await act(async () => copyNow.set(known(whaleCopy)));
    expect(document.querySelector('output')!.textContent).toBe('Closed 1 of 2 · 1 to check');

    // Catches: replacing a copy at the same address (#17931), or a late answer writing through to the new account (#17953).
    // Two copies with different addresses and times cannot tell which part of their identity mattered.
    const finish = api.keep;
    await act(async () => copyNow.set(known({ ...whaleCopy, made: { ...whaleCopy.made, copied: 3000 } })));
    expect(api.kept).toBeNull();
    const sealed = reviewed({ do: 'close', market: 'SOL-PERP', share: '0.5', kind: 'market' });
    await act(async () => finish({ at: beforeOpen, out: accepted(undefined, '0.5'), sealed }));
    expect(api.kept).toBeNull();
    await act(async () => copyNow.set(known({ ...whaleCopy, made: { ...whaleCopy.made, address: '0xother' } })));
    expect(api.kept).toBeNull();
    await act(async () => copyNow.set(known(whaleCopy)));
    expect(api.kept?.sealed.draft).toEqual(sealed.draft);

    // While the standing copy is loading (such as a cross-tab switch), no stale receipt is displayed.
    await act(async () => copyNow.set({ is: 'loading' }));
    expect(api.kept).toBeNull();
    expect(document.querySelector('output')!.textContent).toBe('');

    // Signing out clears the visible receipt even if copy state still holds the prior copy.
    await act(async () => {
      copyNow.set(known(whaleCopy));
      who.set(known({ as: 'visitor', name: null, blocked: 'Sign in to trade.' }));
    });
    expect(api.kept).toBeNull();
    expect(document.querySelector('output')!.textContent).toBe('');

    await act(async () => who.set(known({ as: 'person', name: 'bob', blocked: null })));
    expect(api.kept).toBeNull();
    await act(async () => who.set(known({ as: 'person', name: 'alice', blocked: null })));
    expect(api.kept?.sealed.draft).toEqual(sealed.draft);

    // Only a later fill in the receipt's own market makes its account of that trade stale.
    const fill = (market: string) => partial<Fill>({ market, at: beforeOpen + 10_000 });
    await act(async () => fills.set(known([fill('BTC-PERP')])));
    expect(api.kept?.sealed.draft).toEqual(sealed.draft);
    await act(async () => fills.set(known([fill('SOL-PERP')])));
    expect(api.kept).toBeNull();
  });
});
