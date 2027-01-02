// @vitest-environment happy-dom
/** Covered phone canvases and rolling numbers stay quiet behind a sheet, and the liquid canvas backs off when frames stall under interaction. TEST figures. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { Candle, Known, Live, Market, Plug, Quote } from '../../plug.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { PhoneCandles } from './candles.tsx';
import { Lens } from './lens.tsx';
import { Liquid, shown } from './liquid.ts';
import { BehindSheet, Pane, Pool } from './pool.tsx';
import { Roll } from './roll.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(some: Partial<T>): T => some as T;

function cell<T>(value: T): Live<T> & { set(next: T): void } {
  let now: Known<T> = { is: 'known', value, at: 0 };
  const all = new Set<() => void>();
  return {
    read: () => now,
    watch: (tell) => (all.add(tell), () => all.delete(tell)),
    set(next) {
      now = { is: 'known', value: next, at: 0 };
      all.forEach((tell) => tell());
    },
  };
}

function makeFrames(start = 1000) {
  let now = start,
    nextId = 1;
  const queued = new Map<number, FrameRequestCallback>();
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback): number => {
    const id = nextId++;
    queued.set(id, cb);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number): void => {
    queued.delete(id);
  });
  return {
    get now(): number {
      return now;
    },
    get pending(): number {
      return queued.size;
    },
    advance(ms: number): void {
      now += ms;
    },
    runNext(advanceMs = 16): number {
      now += advanceMs;
      const entries = [...queued.entries()];
      queued.clear();
      for (const [, cb] of entries) cb(now);
      return entries.length;
    },
  };
}

function makeGl() {
  let draws = 0,
    presents = 0;
  const gl = new Proxy({} as Record<string, unknown>, {
    get: (_, key) => {
      if (key === 'getExtension') return () => null;
      if (key === 'isContextLost') return () => false;
      if (key === 'bindFramebuffer')
        return (_target: unknown, fb: unknown) => {
          if (fb === null) presents++;
        };
      if (key === 'drawArrays' || key === 'drawArraysInstanced')
        return () => {
          draws++;
        };
      if (typeof key === 'string' && /^[A-Z]/.test(key)) return 1;
      return () => 1;
    },
  });
  return {
    gl,
    get draws(): number {
      return draws;
    },
    get presents(): number {
      return presents;
    },
    resetDraws(): void {
      draws = 0;
      presents = 0;
    },
  };
}

const bar = (i: number, close: number): Candle => ({
  t: Date.UTC(2026, 11, 25, 0) + i * 900_000,
  o: close - 10,
  h: close + 20,
  l: close - 20,
  c: close,
  v: 10,
});

const mounted: { root: Root; box: HTMLElement }[] = [];
const liquids: Liquid[] = [];

function mount(): { root: Root; box: HTMLElement } {
  const box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box);
  mounted.push({ root, box });
  return { root, box };
}

function startLiquid(onStall: () => void): { liquid: Liquid; canvas: HTMLCanvasElement; gl: ReturnType<typeof makeGl> } {
  const canvas = document.createElement('canvas'),
    gl = makeGl();
  vi.spyOn(canvas, 'getContext').mockImplementation((id) => (id === 'webgl2' ? (gl.gl as never) : null));
  const liquid = new Liquid(canvas, null, onStall);
  liquids.push(liquid);
  return { liquid, canvas, gl };
}

afterEach(() => {
  while (liquids.length) liquids.pop()!.close();
  while (mounted.length) {
    const item = mounted.pop()!;
    act(() => item.root.unmount());
    item.box.remove();
  }
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// Catches: PhoneCandles repainting on every tick behind a sheet, or staying stale on uncover when no new quote arrives; types, lint and existing tests miss BehindSheet canvas gating.
it('PhoneCandles skips painting while BehindSheet is true and paints the latest price on uncover with no new quote', () => {
  const frames = makeFrames();
  let paints = 0;
  let drawn: string[] = [];
  const pen = new Proxy({} as Record<string, unknown>, {
    get: (_, name) =>
      name === 'clearRect'
        ? () => {
            paints++;
            drawn = [];
          }
        : name === 'fillText'
          ? (word: string) => void drawn.push(word)
          : name === 'measureText'
            ? (word: string) => ({ width: word.length * 6 })
            : () => {},
    set: () => true,
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => pen as never);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(360);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(240);

  const candles = cell<readonly Candle[]>([bar(0, 59_950), bar(1, 59_980), bar(2, 60_000)]),
    quote = cell(partial<Quote>({ mark: '60000' })),
    market = partial<Market>({ id: 'BTC-PERP', base: 'BTC', quote: 'USDC', priceStep: () => '1' }),
    plug = partial<Plug>({
      candles: () => ({ ...candles, older: async () => false }),
      quote: () => quote,
    }),
    { root, box } = mount(),
    render = (covered: boolean) =>
      act(() =>
        root.render(
          <HouseIs.Provider value={partial<House>({ plug })}>
            <BehindSheet.Provider value={covered}>
              <PhoneCandles market="BTC-PERP" m={market} span="1D" marks={[]} height={240} />
            </BehindSheet.Provider>
          </HouseIs.Provider>,
        ),
      );

  render(false);
  const canvas = box.querySelector('canvas')!;
  canvas.width = 360;
  canvas.height = 240;
  frames.runNext(16);
  expect(paints).toBe(1);
  expect(drawn).toContain('60,000');

  // Cover with a sheet, then push both new candles and a new quote.
  paints = 0;
  drawn = [];
  render(true);
  frames.runNext(16);
  expect(paints).toBe(0);

  act(() => {
    candles.set([bar(0, 59_950), bar(1, 59_980), bar(2, 60_000), bar(3, 60_100)]);
    quote.set(partial<Quote>({ mark: '60123' }));
  });
  frames.runNext(16);
  frames.runNext(16);
  expect(paints).toBe(0);
  expect(drawn).toEqual([]);

  // Uncover with no further quote or candle arriving: paints the latest price on the next animation frame.
  render(false);
  expect(paints).toBe(0);
  expect(frames.pending).toBeGreaterThan(0);

  frames.runNext(16);
  expect(paints).toBe(1);
  expect(drawn).toContain('60,123');
  expect((canvas as { seen?: { bars: readonly Candle[] } }).seen?.bars.at(-1)?.c).toBe(60_100);
});

// Catches: Roll running Web Animations on covered digit updates behind a sheet or replaying stale transitions on uncover; types, lint and existing tests miss BehindSheet animation suppression.
it('Roll updates displayed text immediately while BehindSheet is true without calling Element.prototype.animate', () => {
  const animate = vi.spyOn(Element.prototype, 'animate').mockImplementation(() => ({ cancel() {} }) as Animation),
    { root, box } = mount(),
    render = (covered: boolean, text: string) =>
      act(() =>
        root.render(
          <BehindSheet.Provider value={covered}>
            <Roll price text={text} />
          </BehindSheet.Provider>,
        ),
      );

  render(true, '$60,000.00');
  expect(box.textContent).toBe('$60,000.00');

  render(true, '$60,123.00');
  expect(box.textContent).toBe('$60,123.00');
  expect(box.querySelector('.roll')?.getAttribute('aria-label')).toBe('$60,123.00');
  expect(animate).not.toHaveBeenCalled();

  // Uncovering without a new change does not replay the covered digit animation.
  render(false, '$60,123.00');
  expect(animate).not.toHaveBeenCalled();

  // Once uncovered, a subsequent digit change animates as usual.
  render(false, '$60,124.00');
  expect(box.textContent).toBe('$60,124.00');
  expect(animate).toHaveBeenCalledTimes(1);
});

// Catches: Liquid failing to fall back after 3 consecutive stalled interaction frames, or falsely tripping while idle, loading or hidden; types, lint and existing tests miss the phone stall detector.
it('Liquid triggers onStall after 3 consecutive late frames during active interaction, and never while idle, loading or hidden', () => {
  const frames = makeFrames();
  let readyState: DocumentReadyState = 'complete',
    hidden = false;
  vi.spyOn(document, 'readyState', 'get').mockImplementation(() => readyState);
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);

  const onStall = vi.fn();
  const { liquid } = startLiquid(onStall);
  liquid.place(0, 800, 390, 1600);

  // Idle (no pointerdown/keydown yet): late frames must not trip onStall.
  for (let i = 0; i < 4; i++) frames.runNext(250);
  expect(onStall).not.toHaveBeenCalled();

  // Loading (readyState !== 'complete'): interactions are ignored.
  readyState = 'loading';
  document.dispatchEvent(new Event('pointerdown'));
  document.dispatchEvent(new Event('keydown'));
  for (let i = 0; i < 4; i++) frames.runNext(250);
  expect(onStall).not.toHaveBeenCalled();

  // Hidden: interactions are ignored.
  readyState = 'complete';
  hidden = true;
  document.dispatchEvent(new Event('pointerdown'));
  document.dispatchEvent(new Event('keydown'));
  for (let i = 0; i < 4; i++) frames.runNext(250);
  expect(onStall).not.toHaveBeenCalled();

  // Visible + complete: a non-late frame (<= 200ms) or visibilitychange resets the streak.
  hidden = false;
  document.dispatchEvent(new Event('visibilitychange'));
  document.dispatchEvent(new Event('pointerdown'));
  frames.runNext(250);
  frames.runNext(250);
  frames.runNext(200);
  frames.runNext(250);
  frames.runNext(250);
  expect(onStall).not.toHaveBeenCalled();

  document.dispatchEvent(new Event('visibilitychange'));
  for (let i = 0; i < 4; i++) frames.runNext(250);
  expect(onStall).not.toHaveBeenCalled();

  // 3 consecutive late frames (> 200ms) after pointerdown trigger onStall on the 3rd.
  document.dispatchEvent(new Event('pointerdown'));
  frames.runNext(250);
  frames.runNext(250);
  expect(onStall).not.toHaveBeenCalled();
  frames.runNext(250);
  expect(onStall).toHaveBeenCalledTimes(1);

  // Same after keydown on a fresh Liquid instance.
  const onKeyStall = vi.fn();
  const second = startLiquid(onKeyStall);
  second.liquid.place(0, 800, 390, 1600);
  document.dispatchEvent(new Event('keydown'));
  frames.runNext(250);
  frames.runNext(250);
  expect(onKeyStall).not.toHaveBeenCalled();
  frames.runNext(250);
  expect(onKeyStall).toHaveBeenCalledTimes(1);
});

// Catches: held Liquid burning GPU frames behind a sheet, missing a resize/context-restore redraw, or stopping stall detection while a sheet covers the page; types, lint and existing tests miss the held frame loop.
it('Liquid skips redrawing while held unless !fresh, and still samples late frames for 800ms after interaction', () => {
  const frames = makeFrames();
  vi.spyOn(document, 'readyState', 'get').mockReturnValue('complete');
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);

  const onStall = vi.fn();
  const { liquid, canvas, gl } = startLiquid(onStall);
  liquid.place(0, 800, 390, 1600);
  frames.runNext(16);
  expect(gl.draws).toBeGreaterThan(0);

  // Hold behind a sheet: fresh background is not redrawn on touch/wake and stops looping when idle.
  gl.resetDraws();
  liquid.held = true;
  liquid.touch();
  liquid.wake();
  frames.runNext(16);
  expect(gl.draws).toBe(0);
  expect(frames.pending).toBe(0);

  // After interaction, keep sampling for 800ms without redrawing, then stop once frames stay healthy.
  document.dispatchEvent(new Event('pointerdown'));
  expect(frames.pending).toBe(1);
  for (let i = 0; i < 7; i++) {
    frames.runNext(100);
    expect(gl.draws).toBe(0);
    expect(frames.pending).toBe(1);
  }
  frames.runNext(100);
  expect(gl.draws).toBe(0);
  expect(frames.pending).toBe(0);

  // Rotation/resize or a restored graphics context flips fresh=false and draws once, then stays quiet again.
  liquid.place(0, 390, 800, 1600);
  frames.runNext(16);
  expect(gl.draws).toBeGreaterThan(0);
  expect(frames.pending).toBe(0);

  gl.resetDraws();
  liquid.touch();
  frames.runNext(16);
  expect(gl.draws).toBe(0);

  canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
  // Chrome paints it white until the graphics are back.
  expect(canvas.style.visibility).toBe('hidden');
  canvas.dispatchEvent(new Event('webglcontextrestored'));
  expect(canvas.style.visibility).toBe('');
  frames.runNext(16);
  expect(gl.draws).toBeGreaterThan(0);
  expect(frames.pending).toBe(0);

  // Even while held and fresh, 3 consecutive late frames after interaction still trigger onStall without redrawing.
  gl.resetDraws();
  frames.advance(200);
  document.dispatchEvent(new Event('pointerdown'));
  frames.runNext(300);
  expect(gl.draws).toBe(0);
  expect(onStall).not.toHaveBeenCalled();
  expect(frames.pending).toBe(1);

  frames.runNext(300);
  expect(gl.draws).toBe(0);
  expect(onStall).not.toHaveBeenCalled();
  expect(frames.pending).toBe(1);

  frames.runNext(300);
  expect(gl.draws).toBe(0);
  expect(onStall).toHaveBeenCalledTimes(1);
});

// Catches: Pool compiling WebGL2 shaders behind the sign-in door before the room is ever uncovered, or tearing down Liquid when a later sheet opens.
it('Pool defers WebGL2 Liquid until first uncovered, then keeps it mounted while held behind later sheets', () => {
  const frames = makeFrames();
  const gl = makeGl();
  const getContext = vi
    .spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockImplementation((id) => (id === 'webgl2' ? (gl.gl as never) : null));
  const { root, box } = mount();
  const render = (held: boolean) =>
    act(() =>
      root.render(
        <Pool held={held} name="home" over={() => {}}>
          <div>Home</div>
        </Pool>,
      ),
    );

  render(true);
  expect(getContext).not.toHaveBeenCalled();
  expect(shown.liquid).toBeNull();
  expect(box.querySelector('.page')?.classList.contains('bare')).toBe(true);
  expect(box.querySelector('.page')?.hasAttribute('data-stalled')).toBe(false);

  // Uncover after signing in: Liquid mounts once and leaves .bare.
  frames.advance(2000);
  render(false);
  expect(getContext).toHaveBeenCalledTimes(1);
  const instance = shown.liquid;
  expect(instance).not.toBeNull();
  expect(instance?.held).toBe(false);
  expect(box.querySelector('.page')?.classList.contains('bare')).toBe(false);

  // Open a sheet later: keep the same Liquid instance mounted and held so the room stays visible during swipes.
  render(true);
  expect(getContext).toHaveBeenCalledTimes(1);
  expect(shown.liquid).toBe(instance);
  expect(instance?.held).toBe(true);
  expect(box.querySelector('.page')?.classList.contains('bare')).toBe(false);
});

// Catches: the glass lying beside its frame for good, where the graphics took longer to start than a pane has to come up and nothing flows that would look again; types, lint and the tests above miss where the last look was taken.
it('Pool looks at a pane until it stands, however late the first picture came', () => {
  const frames = makeFrames(),
    gl = makeGl();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((id) => (id === 'webgl2' ? (gl.gl as never) : null));
  vi.stubGlobal('matchMedia', () => partial<MediaQueryList>({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
  const { root, box } = mount();
  act(() =>
    root.render(
      <Pool held={false} name="home" over={() => {}}>
        <Pane>Glass</Pane>
      </Pool>,
    ),
  );
  const pane = box.querySelector<HTMLElement>('.pane')!;
  let y = 36,
    running = true;
  pane.getBoundingClientRect = () => partial<DOMRect>({ x: 10, y, width: 300, height: 200 });
  // The browser says it of the whole page at once.
  box.querySelector<HTMLElement>('.page')!.getAnimations = () =>
    running
      ? [
          partial<Animation>({
            playState: 'running',
            effect: partial<KeyframeEffect>({ target: pane, pseudoElement: null, getComputedTiming: () => ({}) }),
          }),
        ]
      : [];
  const drawn = (): number | undefined => shown.liquid?.panes.get(pane)?.y;

  // The first picture comes long after the pane was added, and it waits for its turn.
  frames.runNext(3000);
  frames.runNext(16);
  frames.runNext(16);
  expect(drawn()).toBe(36);
  y = 44;
  frames.runNext(16);
  y = 50;
  running = false;
  for (let i = 0; i < 4; i++) frames.runNext(16);
  expect(drawn()).toBe(50);
  // And then it rests.
  expect(frames.pending).toBe(0);
});

/** A pane whose place is asked is counted: a page of these, of which the first is on its way for 400 ms. */
function room(still: number) {
  const frames = makeFrames(),
    gl = makeGl();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((id) => (id === 'webgl2' ? (gl.gl as never) : null));
  const { root, box } = mount(),
    asked = new Map<Element, number>(),
    began = frames.now;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    asked.set(this, (asked.get(this) ?? 0) + 1);
    const at = panes.indexOf(this),
      way = at === 0 ? Math.max(0, 16 - (frames.now - began) / 25) : 0;
    return partial<DOMRect>(at < 0 ? { x: 0, y: 0, width: 0, height: 0 } : { x: 10, y: at * 100 + way + down, width: 300, height: 90 });
  });
  let panes: HTMLElement[] = [],
    down = 0;
  act(() =>
    root.render(
      <Pool held={false} name="home" over={() => {}}>
        <p>word</p>
        {Array.from({ length: still + 1 }, (_, i) => (
          <Pane key={i}>Glass</Pane>
        ))}
      </Pool>,
    ),
  );
  panes = [...box.querySelectorAll<HTMLElement>('.pane')];
  box.querySelector<HTMLElement>('.page')!.getAnimations = () =>
    frames.now - began < 400
      ? [
          partial<Animation>({
            playState: 'running',
            effect: partial<KeyframeEffect>({ target: panes[0]!, pseudoElement: null, getComputedTiming: () => ({}) }),
          }),
        ]
      : [];
  return {
    frames,
    box,
    panes,
    asked: () => panes.reduce((all, x) => all + (asked.get(x) ?? 0), 0),
    drawn: (i: number) => shown.liquid?.panes.get(panes[i]!)?.y,
    push: (px: number) => (down = px),
  };
}

// Catches: every pane asked for its place in every frame of the first second, though only one of them is on its way; types, lint and the tests above miss how often the page is laid out for it.
it('Pool asks in the first second only the panes that can have moved, and finds each of them where it stands', async () => {
  const { frames, box, asked, drawn, push } = room(9);
  frames.runNext(16);
  // At first it knows none of them.
  expect(asked()).toBe(10);
  for (let i = 0; i < 24; i++) frames.runNext(16);
  // One is on its way: only that one is asked.
  expect(asked()).toBe(10 + 24);
  for (let i = 0; i < 20; i++) frames.runNext(16);
  // It has arrived, and nobody else moved.
  expect(asked()).toBe(10 + 24);
  expect(drawn(0)).toBe(0);

  // A word above them changes, and all of them give way: they are drawn there in the very next frame.
  push(24);
  box.querySelector('p')!.textContent = 'a longer word';
  await Promise.resolve();
  frames.runNext(16);
  expect(asked()).toBe(10 + 24 + 10);
  expect([drawn(0), drawn(9)]).toEqual([24, 924]);
  for (let i = 0; i < 15; i++) frames.runNext(16);
  expect(asked()).toBe(10 + 24 + 10);
});

// Catches: every style of the page worked out only to hear what moves, in a frame that asks all the panes anyway; types, lint and the tests above miss which of the two comes first.
it('Pool hears what moves only after it has asked, where it asks every pane', async () => {
  const { frames, box, panes, asked } = room(3),
    page = box.querySelector<HTMLElement>('.page')!,
    moving = page.getAnimations.bind(page),
    before: number[] = [];
  page.getAnimations = (how) => {
    before.push(asked());
    return moving(how);
  };
  frames.runNext(16);
  expect(before).toEqual([panes.length]);
  // Then only the one on its way is asked, so what moves has to be known first.
  frames.runNext(16);
  expect(before).toEqual([panes.length, panes.length]);
  expect(asked()).toBe(panes.length + 1);
  box.querySelector('p')!.textContent = 'a longer word';
  await Promise.resolve();
  frames.runNext(16);
  expect(before.at(-1)).toBe(2 * panes.length + 1);
});

// Catches: the liquid and the dock's edge waking the whole page in every frame while only the liquid flows, which draws fifteen times a second; types, lint and the tests above miss what a phone in the hand is woken for.
it('Liquid sleeps between two pictures, the floating glass goes along with it, and whatever happens wakes both at once', () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    const frames = makeFrames(),
      { liquid, gl } = startLiquid(() => {});
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
      partial<DOMRect>({ x: 10, y: 700, top: 700, bottom: 800, width: 300, height: 100 }),
    );
    shown.liquid = liquid;
    const { root } = mount();
    act(() => root.render(<Lens />));
    liquid.place(0, 800, 390, 1600);
    const go = (ms: number): number => {
      let woken = 0;
      for (let past = 0; past < ms; past += 16.7) {
        vi.advanceTimersByTime(16.7);
        if (frames.runNext(16.7)) woken++;
      }
      return woken;
    };
    // The dock looks where it stands until it has come up.
    go(1000);
    gl.resetDraws();
    const woken = go(1000);
    // Each picture binds the default framebuffer once (GROUND + optional PANE), while FLOW+SOFT keyframes run at ~6 Hz instead of every frame.
    const pictures = gl.presents;
    expect(pictures).toBeGreaterThanOrEqual(14);
    expect(pictures).toBeLessThanOrEqual(16);
    expect(woken).toBe(pictures);
    expect(gl.draws).toBeLessThan(pictures * 6);

    // Asleep, it is touched: the next frame draws.
    while (frames.pending) {
      vi.advanceTimersByTime(16.7);
      frames.runNext(16.7);
    }
    gl.resetDraws();
    liquid.touch();
    frames.runNext(16.7);
    expect(gl.draws).toBeGreaterThan(0);
  } finally {
    shown.liquid = null;
    vi.useRealTimers();
  }
});
