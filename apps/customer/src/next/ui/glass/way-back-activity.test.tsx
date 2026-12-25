// @vitest-environment happy-dom
import { Activity, act, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Visit } from '../../base/house.ts';
import type { Page } from '../columns/trail.ts';
import type { Room } from './palette.tsx';
import { standAt, useWayBack, visitOf } from './way-back.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function hrefOf(v: Visit): string {
  if (v.room === 'home') return '/home';
  if (v.room === 'coin') return `/coin/${v.part ?? ''}`;
  return `/${v.room}`;
}

function GlassHistoryHarness({ at, under }: { at: Visit; under: boolean }) {
  const [begun] = useState(() => standAt(at));
  const [trail, set] = useState<readonly Page[]>(begun.trail);
  const [room, go] = useState<Room>(begun.room);
  const atRef = useRef(at);
  atRef.current = at;
  const standRef = useRef({ room, trail });
  standRef.current = { room, trail };
  const wasHidden = useRef(false);
  const catchingUp = useRef(false);
  catchingUp.current = false;
  useLayoutEffect(() => {
    if (wasHidden.current) {
      wasHidden.current = false;
      const next = standAt(atRef.current);
      if (next.room !== standRef.current.room || JSON.stringify(next.trail) !== JSON.stringify(standRef.current.trail)) {
        catchingUp.current = true;
        go(next.room);
        set(next.trail);
      }
    }
    return () => {
      wasHidden.current = true;
    };
  }, []);
  useWayBack(
    useMemo(() => ({ room, trail }), [room, trail]),
    (s) => {
      go(s.room);
      set(s.trail);
    },
    (s) => hrefOf(visitOf(s)),
    under,
    catchingUp,
  );
  return (
    <div>
      <span data-room={room} data-trail={JSON.stringify(trail)} />
      <button type="button" data-open-coin onClick={() => set([{ k: 'coin', id: 'BTC' }])} />
      <button type="button" data-go-markets onClick={() => go('markets')} />
    </div>
  );
}

describe('Glass history & Activity hide/re-show invariants', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
    history.replaceState(null, '', '/home');
  });

  // Catches: returning Home -> Desk -> Markets button replacing with stale Home and then pushing Markets (so Back goes Home instead of Desk).
  it('re-anchors cleanly on Home -> Desk -> Markets without pushing a duplicate history entry', () => {
    history.replaceState(null, '', '/home');
    const ops: Array<{ op: 'push' | 'replace'; url: string | URL | null | undefined }> = [];
    const origPush = history.pushState.bind(history);
    const origReplace = history.replaceState.bind(history);
    vi.spyOn(history, 'pushState').mockImplementation((state, unused, url) => {
      ops.push({ op: 'push', url });
      return origPush(state, unused, url);
    });
    vi.spyOn(history, 'replaceState').mockImplementation((state, unused, url) => {
      ops.push({ op: 'replace', url });
      return origReplace(state, unused, url);
    });

    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);

    act(() =>
      root.render(
        <Activity mode="visible">
          <GlassHistoryHarness at={{ room: 'home' }} under={false} />
        </Activity>,
      ),
    );
    expect(host.querySelector('[data-room]')?.getAttribute('data-room')).toBe('home');

    // Leave to Desk (hide Glass, push /trade/futures with null state).
    act(() =>
      root.render(
        <Activity mode="hidden">
          <GlassHistoryHarness at={{ room: 'home' }} under={false} />
        </Activity>,
      ),
    );
    origPush(null, '', '/trade/futures');

    // Click Markets from Desk: front.tsx pushes /markets with null state, then reveals Glass with at={room:'markets'}.
    origPush(null, '', '/markets');
    ops.length = 0;
    act(() =>
      root.render(
        <Activity mode="visible">
          <GlassHistoryHarness at={{ room: 'markets' }} under={false} />
        </Activity>,
      ),
    );

    expect(host.querySelector('[data-room]')?.getAttribute('data-room')).toBe('markets');
    expect(ops).toEqual([{ op: 'replace', url: '/markets' }]);
    act(() => root.unmount());
  });

  // Catches: opening the sign-in Door over Markets with an open sheet wiping out the active room and sheet.
  it('preserves active room and open sheet when Door opens over Home (under=true)', () => {
    history.replaceState(null, '', '/home');
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);

    act(() =>
      root.render(
        <Activity mode="visible">
          <GlassHistoryHarness at={{ room: 'home' }} under={false} />
        </Activity>,
      ),
    );
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-go-markets]')!.click();
      host.querySelector<HTMLButtonElement>('[data-open-coin]')!.click();
    });
    expect(host.querySelector('[data-room]')?.getAttribute('data-room')).toBe('markets');
    expect(host.querySelector('[data-room]')?.getAttribute('data-trail')).toContain('coin');

    // Door opens over Glass (`at` changes to another Visit, `under` becomes true): must NOT wipe room or trail.
    act(() =>
      root.render(
        <Activity mode="visible">
          <GlassHistoryHarness at={{ room: 'home' }} under={true} />
        </Activity>,
      ),
    );
    expect(host.querySelector('[data-room]')?.getAttribute('data-room')).toBe('markets');
    expect(host.querySelector('[data-room]')?.getAttribute('data-trail')).toContain('coin');
    act(() => root.unmount());
  });
});
