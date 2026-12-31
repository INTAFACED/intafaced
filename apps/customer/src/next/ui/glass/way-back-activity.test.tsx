// @vitest-environment happy-dom
import { Activity, act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Visit } from '../../base/house.ts';
import type { Plug } from '../../plug.ts';
import type { Pay, PayCame } from '../../plug/pay.ts';
import { useCollects } from '../pay/here.ts';
import { useGlassStand } from './way-back.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function hrefOf(v: Visit): string {
  if (v.room === 'home') return '/home';
  if (v.room === 'coin') return `/coin/${v.part ?? ''}`;
  if (v.room === 'more') return `/my/${v.part ?? ''}`;
  return `/${v.room}`;
}

function GlassStandProbe({ at, under }: { at: Visit; under: boolean }) {
  const { room, part, trail, go, set } = useGlassStand(at, under, hrefOf);
  return (
    <div>
      <span data-room={room} data-part={part} data-trail={JSON.stringify(trail)} />
      <button type="button" data-open-coin onClick={() => set([{ k: 'coin', id: 'BTC' }])} />
      <button type="button" data-go-markets onClick={() => go('markets')} />
      <button type="button" data-go-card onClick={() => go('more', 'card')} />
      <button type="button" data-go-limits onClick={() => go('more', 'card/limits')} />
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
          <GlassStandProbe at={{ room: 'home' }} under={false} />
        </Activity>,
      ),
    );
    expect(host.querySelector('[data-room]')?.getAttribute('data-room')).toBe('home');

    // Leave to Desk (hide Glass, push /trade/futures with null state).
    act(() =>
      root.render(
        <Activity mode="hidden">
          <GlassStandProbe at={{ room: 'home' }} under={false} />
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
          <GlassStandProbe at={{ room: 'markets' }} under={false} />
        </Activity>,
      ),
    );

    expect(host.querySelector('[data-room]')?.getAttribute('data-room')).toBe('markets');
    expect(ops).toEqual([{ op: 'replace', url: '/markets' }]);
    act(() => root.unmount());
  });

  // Catches: Home was built ahead under the desk, and the first way to its replay or to Money showed plain Home, under the address of Home.
  it('opens the room they go to, also where it was built hidden for another one and nobody has seen it yet', () => {
    history.replaceState(null, '', '/trade/futures');
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const show = (mode: 'visible' | 'hidden', at: Visit): void =>
      act(() =>
        root.render(
          <Activity mode={mode}>
            <GlassStandProbe at={at} under={false} />
          </Activity>,
        ),
      );
    show('hidden', { room: 'home' });
    expect(location.pathname).toBe('/trade/futures');
    history.pushState(null, '', '/replay');
    show('visible', { room: 'replay' });
    expect(host.querySelector('[data-room]')?.getAttribute('data-room')).toBe('replay');
    expect(location.pathname).toBe('/replay');
    act(() => root.unmount());
  });

  // Catches: Back from a part of a later room left the whole room, a reload in it opened its first page, or a part stuck to the next room.
  it('makes each part of a later room a step of its own, and comes back to the one before it', async () => {
    const show = (at: Visit): { host: HTMLElement; end(): void } => {
      const host = document.createElement('div'),
        root = createRoot(host);
      document.body.append(host);
      act(() => root.render(<GlassStandProbe at={at} under={false} />));
      return { host, end: () => act(() => root.unmount()) };
    };
    let { host, end } = show({ room: 'home' });
    const now = (): [string | null | undefined, string | null | undefined, string] => {
        const it = host.querySelector('[data-room]');
        return [it?.getAttribute('data-room'), it?.getAttribute('data-part'), location.pathname];
      },
      press = (what: string): void => act(() => host.querySelector<HTMLButtonElement>(`[${what}]`)!.click()),
      back = (): Promise<void> =>
        act(async () => {
          const there = new Promise((done) => addEventListener('popstate', done, { once: true }));
          history.back();
          await there;
        });
    press('data-go-card');
    expect(now()).toEqual(['more', 'card', '/my/card']);
    press('data-go-limits');
    expect(now()).toEqual(['more', 'card/limits', '/my/card/limits']);
    end();
    ({ host, end } = show({ room: 'home' }));
    expect(now()).toEqual(['more', 'card/limits', '/my/card/limits']);
    await back();
    expect(now()).toEqual(['more', 'card', '/my/card']);
    press('data-go-markets');
    expect(now()).toEqual(['markets', null, '/markets']);
    end();
  });

  // Catches: opening the sign-in Door over Markets with an open sheet wiping out the active room and sheet.
  it('preserves active room and open sheet when Door opens over Home and closes via lookAround', () => {
    history.replaceState(null, '', '/home');
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);

    act(() =>
      root.render(
        <Activity mode="visible">
          <GlassStandProbe at={{ room: 'home' }} under={false} />
        </Activity>,
      ),
    );
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-go-markets]')!.click();
      host.querySelector<HTMLButtonElement>('[data-open-coin]')!.click();
    });
    expect(host.querySelector('[data-room]')?.getAttribute('data-room')).toBe('markets');
    expect(host.querySelector('[data-room]')?.getAttribute('data-trail')).toContain('coin');

    // Door opens over Glass (`under` becomes true), then closes back to same `at` (`lookAround`): must NOT wipe room or trail.
    act(() =>
      root.render(
        <Activity mode="visible">
          <GlassStandProbe at={{ room: 'home' }} under={true} />
        </Activity>,
      ),
    );
    expect(host.querySelector('[data-room]')?.getAttribute('data-room')).toBe('markets');
    expect(host.querySelector('[data-room]')?.getAttribute('data-trail')).toContain('coin');

    act(() =>
      root.render(
        <Activity mode="visible">
          <GlassStandProbe at={{ room: 'home' }} under={false} />
        </Activity>,
      ),
    );
    expect(host.querySelector('[data-room]')?.getAttribute('data-room')).toBe('markets');
    expect(host.querySelector('[data-room]')?.getAttribute('data-trail')).toContain('coin');
    act(() => root.unmount());
  });

  // Catches: visitor on Home opens Door (e.g. clicking Money) and signs in -> goOn navigates to Money without remounting Glass,
  // and stale Home overwrites /money back to /home.
  it('applies the new destination room when Door closes after sign-in', () => {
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

    // Visitor stands on Home.
    act(() =>
      root.render(
        <Activity mode="visible">
          <GlassStandProbe at={{ room: 'home' }} under={false} />
        </Activity>,
      ),
    );
    // Visitor clicks Money -> Door opens over Home.
    origPush(null, '', '/login?redirect=%2Fmoney');
    act(() =>
      root.render(
        <Activity mode="visible">
          <GlassStandProbe at={{ room: 'home' }} under={true} />
        </Activity>,
      ),
    );
    // Visitor signs in -> goOn replaces URL with /money and closes Door with at={room:'money'}.
    origReplace(null, '', '/money');
    ops.length = 0;
    act(() =>
      root.render(
        <Activity mode="visible">
          <GlassStandProbe at={{ room: 'money' }} under={false} />
        </Activity>,
      ),
    );

    expect(host.querySelector('[data-room]')?.getAttribute('data-room')).toBe('money');
    expect(location.pathname).toBe('/money');
    expect(ops).toEqual([{ op: 'replace', url: '/money' }]);
    act(() => root.unmount());
  });

  // Catches: visitor landing directly on /money mounts Glass behind Door (`under=true`, `at={room:'home'}`),
  // then signs in onto Money (`under=false`, `at={room:'money'}`).
  it('applies destination when Glass initially mounts behind the Door and Door closes onto Money', () => {
    history.replaceState(null, '', '/login?redirect=%2Fmoney');
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);

    act(() =>
      root.render(
        <Activity mode="visible">
          <GlassStandProbe at={{ room: 'home' }} under={true} />
        </Activity>,
      ),
    );
    expect(host.querySelector('[data-room]')?.getAttribute('data-room')).toBe('home');

    history.replaceState(null, '', '/money');
    act(() =>
      root.render(
        <Activity mode="visible">
          <GlassStandProbe at={{ room: 'money' }} under={false} />
        </Activity>,
      ),
    );

    expect(host.querySelector('[data-room]')?.getAttribute('data-room')).toBe('money');
    expect(location.pathname).toBe('/money');
    act(() => root.unmount());
  });

  // Catches: a payment link opened signed out, and forgotten the moment its reader had signed in, because the way to Money took its page away.
  it('keeps the page of a payment link that waited behind the Door, and forgets the link only once that page is closed', () => {
    history.replaceState(null, '', '/home');
    const forget = vi.fn(),
      now = { is: 'known', value: { item: null, from: null, words: 'TEST', can: false } as PayCame, at: 0 } as const,
      came: Pay['came'] = { read: () => now, watch: () => () => undefined },
      plug = { pay: { came, forget } as Partial<Pay> } as Plug;
    function Collects({ at, under }: { at: Visit; under: boolean }) {
      const { room, trail, go, set, back } = useGlassStand(at, under, hrefOf);
      useCollects(
        plug,
        trail.some((p) => p.k === 'collect'),
        under,
        () => {
          go('home');
          set([{ k: 'collect' }]);
        },
      );
      return <button type="button" data-room={room} data-trail={trail.map((p) => p.k).join()} onClick={() => back(0)} />;
    }
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host),
      page = () => host.querySelector('button')!;
    // They look around first, and go to the Door from the page of the link.
    act(() => root.render(<Collects at={{ room: 'home' }} under={false} />));
    expect(page().dataset['trail']).toBe('collect');
    history.pushState(null, '', '/login?redirect=%2Fmoney');
    act(() => root.render(<Collects at={{ room: 'home' }} under />));
    expect(page().dataset['trail']).toBe('collect');

    history.replaceState(null, '', '/money');
    act(() => root.render(<Collects at={{ room: 'money' }} under={false} />));
    expect(page().dataset).toMatchObject({ room: 'home', trail: 'collect' });
    expect(location.pathname).toBe('/home');
    expect(forget).not.toHaveBeenCalled();

    act(() => page().click());
    expect(page().dataset['trail']).toBe('');
    expect(forget).toHaveBeenCalledTimes(1);
    act(() => root.unmount());
  });
});
