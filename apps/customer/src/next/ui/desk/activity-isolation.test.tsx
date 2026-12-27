// @vitest-environment happy-dom
/** Hidden rooms kept alive in React 19 <Activity> must ignore keys and never confirm or renew reviews/holds. TEST figures. */
import './no-owner-stacks.testkit.ts';
import { Activity, act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Draft, Known, Live, Outcome, Plug, Position, Reviewed } from '../../plug.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { useReview } from '../columns/sure.tsx';
import { Hold } from '../glass/hold.tsx';
import { Small } from '../glass/small.tsx';
import { Engine, Shell } from './core.tsx';
import { useAcceptedMargins, useMargins } from './margins.ts';
import { RowExit, type RowHold } from './parts/RowExit.tsx';
import { Review } from './Review.tsx';
import { DeskKeys } from './Workspace.tsx';

vi.mock('./parts/Exposure', () => ({ Exposure: () => null }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(some: Partial<T>): T => some as T;
const live = <T,>(value: T, is: 'known' | 'old' = 'known'): Live<T> => {
  const known: Known<T> = { is, value, at: 0 };
  return { read: () => known, watch: () => () => {} };
};

const position = partial<Position>({
  market: 'ETH-PERP',
  side: 'long',
  size: '0.5',
  entry: '3000',
  openedAt: 1,
  guards: [],
});

const pass = async (ms: number): Promise<void> => {
  for (let gone = 0; gone < ms; gone += 50) await act(async () => vi.advanceTimersByTimeAsync(50));
};

describe('React <Activity> hidden room isolation', () => {
  let root: Root;

  beforeEach(() => {
    vi.useFakeTimers({
      now: 1_000_000,
      toFake: [
        'Date',
        'performance',
        'setTimeout',
        'clearTimeout',
        'setInterval',
        'clearInterval',
        'requestAnimationFrame',
        'cancelAnimationFrame',
      ],
    });
    localStorage.clear();
    Element.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 40, 20);
    document.body.innerHTML = '<div id="root"></div>';
    root = createRoot(document.getElementById('root')!);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  // Catches: pressing a digit, F, or trading shortcut on Home reaching a hidden Desk kept alive in <Activity>.
  it('keys pressed while Desk is hidden never reach DeskKeys (including digits 1-9 and F)', async () => {
    const prepare = vi.fn();
    const review = vi.fn();
    const popup = vi.fn();
    const plug = partial<Plug>({
      mode: 'test',
      positions: live([position]),
      who: live({ as: 'person', name: null, blocked: null }) as never,
    });
    const shell = { market: 'ETH-PERP', prepare, review, popup, tell: vi.fn() };

    const renderDesk = (mode: 'visible' | 'hidden') =>
      act(async () =>
        root.render(
          <Activity mode={mode}>
            <Engine.Provider value={plug}>
              <Shell.Provider value={shell as never}>
                <DeskKeys />
              </Shell.Provider>
            </Engine.Provider>
          </Activity>,
        ),
      );

    await renderDesk('visible');
    // Sanity check: while visible, Desk handles shortcuts and digits.
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '5', bubbles: true }));
    });
    expect(prepare).toHaveBeenCalledTimes(2);
    prepare.mockClear();

    // Start holding F while visible, then hide Desk before 650 ms elapses.
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', bubbles: true }));
    });
    await pass(300);
    await renderDesk('hidden');
    await pass(2_000);
    expect(review).not.toHaveBeenCalled();

    // While hidden (e.g. user is on Home), no digit, F, or trading shortcut may reach DeskKeys.
    for (const key of ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'f', 'F', 'b', 'B', 's', 'S', ',']) {
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      });
    }
    for (const key of ['H', 'R', 'F', 'Q', 'B', 'S']) {
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey: true, bubbles: true }));
      });
    }
    // Wait long enough for any F-hold timer (650 ms) to fire if it had armed.
    await pass(2_000);
    expect(prepare).not.toHaveBeenCalled();
    expect(review).not.toHaveBeenCalled();
    expect(popup).not.toHaveBeenCalled();
  });

  // Catches: a Desk Review or RowExit hold confirming or renewing itself while Desk is hidden in <Activity>.
  it('hidden Desk review and row hold can neither confirm nor renew themselves', async () => {
    const sent: Draft[] = [];
    let reviewCalls = 0;
    const plug = partial<Plug>({
      mode: 'test',
      account: live({}) as never,
      orders: live([]),
      markets: live([]),
      holds: live([]),
      positions: live([position]),
      who: live({ as: 'person', name: null, blocked: null }) as never,
      quote: () => live({ mark: '3000', bid: '2999', ask: '3001' }) as never,
      async review(draft) {
        reviewCalls += 1;
        const free = { equity: '1000', free: '900', marginUsed: '100' };
        return {
          id: `rev-${reviewCalls}`,
          draft,
          words: 'TEST',
          until: Date.now() + 30_000,
          preview: {
            size: '0.5',
            effect: 'closes',
            problems: [],
            price: '3000',
            worst: '2985',
            fee: '0.3',
            liquidation: { before: null, after: null },
            before: free,
            after: free,
          },
        } as never;
      },
      async send(reviewed): Promise<Outcome> {
        sent.push(reviewed.draft);
        return { result: 'accepted', filled: '0.5', price: '3000', orders: ['a'], protected: false };
      },
    });

    function DeskReviewProbe() {
      const [open, show] = useState<{ draft: Draft; hold?: RowHold | undefined } | null>(null);
      const shell = { review: (draft: Draft, hold?: RowHold) => show({ draft, hold }), tell: vi.fn(), market: 'ETH-PERP' };
      return (
        <Engine.Provider value={plug}>
          <Shell.Provider value={shell as never}>
            <RowExit position={position} share="1" />
            {open && <Review draft={open.draft} hold={open.hold} close={() => show(null)} accepted={() => {}} />}
          </Shell.Provider>
        </Engine.Provider>
      );
    }

    const renderProbe = (mode: 'visible' | 'hidden') =>
      act(async () =>
        root.render(
          <Activity mode={mode}>
            <DeskReviewProbe />
          </Activity>,
        ),
      );

    await renderProbe('visible');
    const closeBtn = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Close')!;

    // Hold Close long enough to open the review with RowHold (350 ms), then hide before confirmation (700 ms).
    await act(async () => {
      closeBtn.dispatchEvent(
        new PointerEvent('pointerdown', { bubbles: true, isPrimary: true, pointerId: 1, buttons: 1, clientX: 5, clientY: 5 }),
      );
    });
    await pass(400);
    expect(reviewCalls).toBe(1);
    expect(document.querySelector('dialog')).not.toBeNull();

    // Hide the Desk in <Activity>: hold must cancel, confirmation must never fire, and review must never renew.
    await renderProbe('hidden');
    await pass(120_000);
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', bubbles: true }));
    });
    await pass(5_000);

    expect(sent).toEqual([]);
    expect(reviewCalls).toBe(1);

    // Re-showing the Desk must not auto-confirm the cancelled hold.
    await renderProbe('visible');
    await pass(2_000);
    expect(sent).toEqual([]);
  });

  // Catches: a Glass room review (`useReview`) or `<Hold>` confirming or renewing itself while hidden in <Activity>.
  it('hidden Glass review and Hold button can neither confirm nor renew themselves', async () => {
    const confirmed = vi.fn();
    let askCalls = 0;
    const draft: Draft = { do: 'close', market: 'ETH-PERP', share: '1', kind: 'market' };
    const plug = partial<Plug>({
      mode: 'test',
      who: live({ as: 'person', name: null, blocked: null }) as never,
    });
    const house = partial<House>({ plug });

    function GlassReviewProbe() {
      const { r, awake } = useReview<Draft, Reviewed>(
        draft,
        async (d) => {
          askCalls += 1;
          return {
            id: `glass-rev-${askCalls}`,
            draft: d,
            words: 'TEST',
            until: Date.now() + 30_000,
          } as Reviewed;
        },
        false,
        0,
      );
      return (
        <div>
          <span data-rev={r?.id ?? ''} />
          <Hold off={!awake} go={confirmed}>
            Hold to close
          </Hold>
        </div>
      );
    }

    const renderProbe = (mode: 'visible' | 'hidden') =>
      act(async () =>
        root.render(
          <HouseIs.Provider value={house}>
            <Activity mode={mode}>
              <GlassReviewProbe />
            </Activity>
          </HouseIs.Provider>,
        ),
      );

    await renderProbe('visible');
    await pass(100);
    expect(askCalls).toBe(1);

    const holdBtn = document.querySelector<HTMLButtonElement>('button.hold')!;
    expect(holdBtn.getAttribute('aria-disabled')).toBeNull();

    // Begin holding the button (350 ms < 650 ms HOLD), then hide the room in <Activity>.
    const downEvent = new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, clientX: 5, clientY: 5 });
    Object.defineProperty(downEvent, 'timeStamp', { value: performance.now() });
    await act(async () => {
      holdBtn.dispatchEvent(downEvent);
    });
    await pass(350);
    expect(holdBtn.classList.contains('held')).toBe(true);

    await renderProbe('hidden');
    // Advance 2 minutes (4x review TTL) and send pointerup/Enter while hidden.
    await pass(120_000);
    await act(async () => {
      const upEvent = new PointerEvent('pointerup', { bubbles: true, pointerId: 1, clientX: 5, clientY: 5 });
      Object.defineProperty(upEvent, 'timeStamp', { value: performance.now() });
      window.dispatchEvent(upEvent);
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    await pass(2_000);

    expect(confirmed).not.toHaveBeenCalled();
    expect(askCalls).toBe(1);

    // Re-showing the room leaves the hold cleanly reset (not stuck in `.held`) and never sends on its own.
    await renderProbe('visible');
    await pass(1_000);
    expect(holdBtn.classList.contains('held')).toBe(false);
    expect(confirmed).not.toHaveBeenCalled();
  });

  // Catches: Small sparkline canvases leaking contextrestored/pointermove/pointerleave listeners across Activity hide/show cycles.
  it('Small sparkline canvases clean up all canvas listeners across Activity hide/show cycles', async () => {
    const adds: Record<string, number> = {};
    const removes: Record<string, number> = {};
    const origAdd = HTMLCanvasElement.prototype.addEventListener;
    const origRemove = HTMLCanvasElement.prototype.removeEventListener;
    vi.spyOn(HTMLCanvasElement.prototype, 'addEventListener').mockImplementation(function (
      this: HTMLCanvasElement,
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: boolean | AddEventListenerOptions,
    ) {
      adds[type] = (adds[type] ?? 0) + 1;
      return origAdd.call(this, type, listener, options);
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'removeEventListener').mockImplementation(function (
      this: HTMLCanvasElement,
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: boolean | EventListenerOptions,
    ) {
      removes[type] = (removes[type] ?? 0) + 1;
      return origRemove.call(this, type, listener, options);
    });

    const path = [
      { t: 0, at: 1, p: 100, v: 0 },
      { t: 1, at: 2, p: 101, v: 0.01 },
    ];
    const renderSmall = (mode: 'visible' | 'hidden') =>
      act(async () =>
        root.render(
          <Activity mode={mode}>
            <Small path={path} />
          </Activity>,
        ),
      );

    await renderSmall('visible');
    for (let i = 0; i < 5; i++) {
      await renderSmall('hidden');
      await renderSmall('visible');
    }
    await renderSmall('hidden');

    for (const type of ['contextrestored', 'pointermove', 'pointerleave']) {
      expect(adds[type]).toBe(6);
      expect(removes[type]).toBe(6);
    }
  });

  // Catches: accepted leverage replaying over a later ticket pick when Desk returns from hidden <Activity>.
  it('accepted leverage draft never overwrites a newer margin pick across Activity hide/show', async () => {
    const plug = partial<Plug>({ mode: 'test' });
    const acceptedDraft: Draft = { do: 'leverage', market: 'BTC-PERP', leverage: '10', marginMode: 'cross' };
    let pickRef: ((next: { leverage?: string; marginMode?: 'cross' | 'isolated' | null }) => void) | null = null;

    function MarginProbe({ accepted }: { accepted: Draft | null }) {
      useAcceptedMargins(accepted);
      const picked = useMargins('BTC-PERP');
      pickRef = picked.pick;
      return <span data-lev={picked.leverage ?? ''} data-mode={picked.marginMode ?? ''} />;
    }

    const renderProbe = (mode: 'visible' | 'hidden', accepted: Draft | null) =>
      act(async () =>
        root.render(
          <Engine.Provider value={plug}>
            <Activity mode={mode}>
              <MarginProbe accepted={accepted} />
            </Activity>
          </Engine.Provider>,
        ),
      );

    await renderProbe('visible', acceptedDraft);
    expect(document.querySelector('[data-lev]')?.getAttribute('data-lev')).toBe('10');

    // User later picks 3x isolated in the flat ticket without another review.
    await act(async () => {
      pickRef?.({ leverage: '3', marginMode: 'isolated' });
    });
    expect(document.querySelector('[data-lev]')?.getAttribute('data-lev')).toBe('3');
    expect(document.querySelector('[data-mode]')?.getAttribute('data-mode')).toBe('isolated');

    // Hide Desk in <Activity> and return: the old accepted draft must NOT overwrite the 3x pick.
    await renderProbe('hidden', acceptedDraft);
    await renderProbe('visible', acceptedDraft);
    expect(document.querySelector('[data-lev]')?.getAttribute('data-lev')).toBe('3');
    expect(document.querySelector('[data-mode]')?.getAttribute('data-mode')).toBe('isolated');
  });
});
