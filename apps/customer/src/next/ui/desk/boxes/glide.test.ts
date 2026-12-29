// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { crosses, Glide, GLIDE, MEANT } from './glide.ts';
import type { Rect } from './layout.ts';

/**
 * What a glide can do to somebody's money: a press that lands on what has just moved under the finger. The browser's own animations are played here by
 * hand: `pass` lets time run.
 */
const partial = <T>(some: Partial<T>): T => some as T;
const T0 = 10_000;
let now = T0,
  calm = false,
  page: HTMLElement,
  glide: Glide,
  runs: { el: Element; state: AnimationPlayState; hangs?: boolean; from: number; at: number; long: number; frames: Keyframe[] }[] = [];
const box = (id: string): HTMLElement => page.querySelector<HTMLElement>(`[data-box="${id}"]`)!;
const seen = (id: string): Rect => {
  const { left, top, width, height } = box(id).style;
  return { x: parseFloat(left), y: parseFloat(top), w: parseFloat(width), h: parseFloat(height) };
};
/** The way of a box that is on it now: the first picture's place, or none. */
const wayOf = (id: string): string | undefined =>
  runs.find((r) => r.el === box(id) && r.state !== 'idle' && r.at < r.long && r.frames[0]?.transform)?.frames[0]!.transform as
    string | undefined;
let asked: FrameRequestCallback[] = [];
/** One picture, which took so long. */
const draw = (ms = 0): void => {
  now += ms;
  for (const r of runs) if (r.state === 'running' && !r.hangs) r.at = Math.min(r.long, r.at + ms);
  for (const r of runs) if (r.state === 'running' && r.at >= r.long) r.state = 'finished';
  for (const f of asked.splice(0)) f(now);
};
const pass = (ms: number): void => {
  for (let left = ms; left > 0; left -= 10) draw(Math.min(left, 10));
};
/** `drawn`: the two heavy pictures of the new desk are over. */
function stand(all: Record<string, Rect | null>, glides = true, turned = false, drawn = true): void {
  for (const [id, rect] of Object.entries(all)) {
    let el = box(id);
    if (!el) {
      el = document.createElement('div');
      el.dataset['box'] = id;
      el.className = 'box';
      el.innerHTML = '<button>Close</button>';
      page.append(el);
    }
    glide.put(id, el, id.replace(/\d+$/, ''), rect);
  }
  glide.go(page, glides, turned);
  for (let i = 0; drawn && i < 2; i++) draw();
}
/** A finger on the button of a box, down and up. What the button heard. */
function press(id: string, more: { early?: number; key?: boolean } = {}): string[] {
  const button = box(id).querySelector('button')!,
    heard: string[] = [],
    hear = (e: Event): void => void heard.push(e.type),
    types = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'];
  for (const t of types) button.addEventListener(t, hear);
  for (const t of more.key ? ['click'] : types) {
    const e = t.startsWith('pointer')
      ? new PointerEvent(t, { bubbles: true, cancelable: true })
      : new MouseEvent(t, { bubbles: true, cancelable: true, detail: more.key ? 0 : 1 });
    Object.defineProperty(e, 'timeStamp', { value: now - (more.early ?? 0) });
    button.dispatchEvent(e);
  }
  for (const t of types) button.removeEventListener(t, hear);
  return heard;
}
const ALL = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'];
let off: () => void;
beforeEach(() => {
  now = T0;
  calm = false;
  runs = [];
  asked = [];
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.spyOn(window, 'matchMedia').mockImplementation(() => partial<MediaQueryList>({ matches: calm }));
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((f) => asked.push(f));
  Element.prototype.animate = function (frames, how) {
    const o = how as KeyframeAnimationOptions,
      run: (typeof runs)[number] = {
        el: this as Element,
        state: 'running',
        from: now,
        at: 0,
        long: Number(o.duration) + Number(o.delay ?? 0),
        frames: frames as Keyframe[],
      };
    runs.push(run);
    return partial<Animation>({
      get playState() {
        return run.state;
      },
      pause: () => void (run.state = 'paused'),
      // Chromium at its worst: it says it runs, and never names a start for what was stopped before its first picture.
      play: () => void Object.assign(run, { state: 'running', hangs: true }),
      get timeline() {
        return partial<AnimationTimeline>({ currentTime: now });
      },
      get currentTime() {
        return run.at;
      },
      set currentTime(at) {
        run.at = Number(at);
      },
      set startTime(from: number) {
        Object.assign(run, { state: 'running', at: now - from });
      },
      cancel: () => void (run.state = 'idle'),
      effect: partial<AnimationEffect>({ getComputedTiming: () => ({ progress: run.at < run.long ? run.at / run.long : null }) }),
    });
  };
  page = document.createElement('main');
  document.body.append(page);
  glide = new Glide();
  off = glide.listen(window);
});
afterEach(() => {
  off();
  page.remove();
  vi.restoreAllMocks();
  vi.useRealTimers();
});
const LEFT = { x: 0, y: 0, w: 500, h: 400 },
  RIGHT = { x: 504, y: 0, w: 300, h: 400 },
  WIDE = { x: 0, y: 0, w: 600, h: 400 },
  SMALL = { x: 604, y: 0, w: 200, h: 400 };
const first = (): void => {
  stand({ chart1: LEFT, ticket1: RIGHT }, true, true);
  pass(5000);
};

it('takes no press in the order box while it is on its way, nor one that was meant for what stood there before', () => {
  first();
  expect(press('ticket1')).toEqual(ALL);
  stand({ chart1: WIDE, ticket1: SMALL });
  expect(wayOf('ticket1')).toBe('translate(-100px, 0px)');
  pass(GLIDE / 2);
  expect(press('ticket1')).toEqual(['pointerup']);
  pass(GLIDE / 2);
  // It stands, and the finger was already on its way when it began to move.
  expect(press('ticket1')).toEqual(['pointerup']);
  pass(MEANT - GLIDE + 1);
  expect(press('ticket1')).toEqual(ALL);
  // The page was busy and hears late of a press from before.
  pass(100);
  expect(press('ticket1', { early: 200 })).toEqual(['pointerup']);
});

// Catches: an order box that hangs half way after quick presses and takes no press again until the page is loaded anew.
it('takes presses again after a finger that came down before the first picture of the way', () => {
  first();
  stand({ chart1: WIDE, ticket1: SMALL }, true, false, false);
  const finger = (type: string) =>
    box('chart1')
      .querySelector('button')!
      .dispatchEvent(new PointerEvent(type, { bubbles: true }));
  for (let i = 0; i < 3; i++) {
    finger('pointerdown');
    draw(5);
    finger('pointerup');
    draw(5);
  }
  pass(GLIDE + MEANT);
  expect([wayOf('chart1'), box('ticket1').hasAttribute('data-waits')]).toEqual([undefined, false]);
  expect(press('ticket1')).toEqual(ALL);
});

// Catches: a press that is lost without a sign, and a box that says it waits when it doesn't, or goes on saying so.
it('says that an order box takes no press for exactly as long as it takes none', () => {
  const waits = (id: string) => box(id).hasAttribute('data-waits');
  /** Picture by picture: what it says is what a press meets. */
  const agrees = (ms: number): void => {
    for (let left = ms; left > 0; left -= 10) {
      expect([now - T0, waits('ticket1')]).toEqual([now - T0, press('ticket1').length === 1]);
      draw(10);
    }
  };
  first();
  expect(waits('ticket1')).toBe(false);
  for (const how of ['glides', 'less motion', 'under the pointer'] as const) {
    calm = how === 'less motion';
    const matches = vi.spyOn(box('ticket1'), 'matches').mockReturnValue(how === 'under the pointer');
    // The two heavy pictures of a new desk may take as long as they like.
    stand({ chart1: WIDE, ticket1: SMALL }, true, false, false);
    expect(waits('ticket1')).toBe(true);
    draw(400);
    expect(waits('ticket1')).toBe(true);
    draw(400);
    expect(waits('ticket1')).toBe(true);
    agrees(MEANT + 100);
    expect([waits('ticket1'), waits('chart1')]).toEqual([false, false]);
    matches.mockRestore();
    calm = false;
    stand({ chart1: LEFT, ticket1: RIGHT });
    pass(1000);
    expect(waits('ticket1')).toBe(false);
  }
  // Held under a finger elsewhere it stands half way, and goes on saying so.
  stand({ chart1: WIDE, ticket1: SMALL });
  pass(50);
  box('chart1')
    .querySelector('button')!
    .dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  pass(2000);
  expect(waits('ticket1')).toBe(true);
  window.dispatchEvent(new PointerEvent('pointerup'));
  pass(GLIDE + 50);
  expect(waits('ticket1')).toBe(false);
  // The desk goes away in the middle of it.
  stand({ chart1: LEFT, ticket1: RIGHT });
  off();
  expect(waits('ticket1')).toBe(false);
});

it('goes on taking presses in an order box that did not move', () => {
  first();
  stand({ chart1: { ...LEFT, h: 300 }, watchlist1: { x: 0, y: 304, w: 500, h: 96 } });
  pass(20);
  expect(press('ticket1')).toEqual(ALL);
});

it('hears a key on the order all the same: no finger was there', () => {
  first();
  stand({ chart1: WIDE, ticket1: SMALL });
  pass(50);
  press('ticket1');
  expect(press('ticket1', { key: true })).toEqual(['click']);
});

it('puts an order box under the pointer to its place at once, and it still takes no press meant for before', () => {
  first();
  const matches = vi.spyOn(box('ticket1'), 'matches').mockReturnValue(true);
  stand({ chart1: WIDE, ticket1: SMALL });
  expect(wayOf('ticket1')).toBeUndefined();
  expect(wayOf('chart1')).toBeDefined();
  pass(100);
  expect(press('ticket1')).toEqual(['pointerup']);
  matches.mockRestore();
});

it('stands still under a finger on a chart until it lifts, and that press counts', () => {
  first();
  stand({ chart1: WIDE, ticket1: SMALL });
  pass(50);
  const button = box('chart1').querySelector('button')!;
  let heard = 0;
  button.addEventListener('click', () => (heard += 1));
  button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  const held = runs.filter((r) => r.state === 'paused').map((r) => r.at);
  expect(held.length).toBeGreaterThan(1);
  pass(3000);
  expect(runs.filter((r) => r.state === 'paused').map((r) => r.at)).toEqual(held);
  // Nor does an order go out from a desk that stands half way.
  expect(press('ticket1')).toEqual(['pointerup']);
  button.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
  button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
  expect(heard).toBe(1);
  pass(GLIDE);
  expect(wayOf('chart1')).toBeUndefined();
});

it('goes on from where it is seen when the desk changes again on the way', () => {
  first();
  stand({ chart1: WIDE, ticket1: SMALL });
  pass(GLIDE / 2);
  stand({ chart1: LEFT, ticket1: RIGHT });
  expect(seen('ticket1')).toEqual(RIGHT);
  expect(wayOf('ticket1')).toBe('translate(50px, 0px)');
  pass(GLIDE);
  expect(wayOf('ticket1')).toBeUndefined();
});

it('does not go back to begin again when a hand has already pulled the edge there', () => {
  first();
  for (const [id, r] of [
    ['chart1', WIDE],
    ['ticket1', SMALL],
  ] as const)
    Object.assign(box(id).style, { left: `${r.x}px`, width: `${r.w}px` });
  stand({ chart1: WIDE, ticket1: SMALL });
  expect(runs.filter((r) => r.state === 'running')).toEqual([]);
  expect(press('ticket1')).toEqual(ALL);
});

it('moves nothing for whoever asked for less motion, on the first desk, or when the window turns', () => {
  first();
  expect(runs).toEqual([]);
  stand({ chart1: WIDE, ticket1: SMALL }, true, true);
  expect(runs).toEqual([]);
  expect(press('ticket1')).toEqual(ALL);
  calm = true;
  stand({ chart1: LEFT, ticket1: RIGHT });
  expect(runs).toEqual([]);
  expect(seen('ticket1')).toEqual(RIGHT);
  expect(press('ticket1')).toEqual(['pointerup']);
});

it('never lets one box slide over another: who would cross stands at its new place at once', () => {
  first();
  stand({ chart1: { x: 304, y: 0, w: 500, h: 400 }, ticket1: { x: 0, y: 0, w: 300, h: 400 } });
  expect(wayOf('chart1')).toBeDefined();
  expect(wayOf('ticket1')).toBeUndefined();
  expect(crosses([LEFT, WIDE], [RIGHT, SMALL])).toBe(false);
});

it('lets the desk go on when the finger lifts somewhere else, and holds nothing for the other button', () => {
  first();
  stand({ chart1: WIDE, ticket1: SMALL });
  const button = box('chart1').querySelector('button')!;
  button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 2 }));
  expect(runs.some((r) => r.state === 'paused')).toBe(false);
  button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  expect(runs.some((r) => r.state === 'paused')).toBe(true);
  window.dispatchEvent(new Event('blur'));
  draw();
  expect(runs.some((r) => r.state === 'paused')).toBe(false);
});

it('takes every press on a tab, however quickly they follow each other', () => {
  stand({ positions1: LEFT, orders1: null, ticket1: RIGHT }, true, true);
  pass(5000);
  stand({ positions1: null, orders1: LEFT });
  pass(30);
  expect(press('orders1')).toEqual(ALL);
});

it('shows what left for a moment, takes a press on it, and leaves nothing behind', () => {
  vi.useFakeTimers({ toFake: ['setTimeout'] });
  first();
  const el = box('ticket1'),
    host = document.createElement('div');
  host.append(...el.childNodes);
  glide.drop('ticket1', el, host);
  el.remove();
  stand({ chart1: { x: 0, y: 0, w: 804, h: 400 } });
  const went = page.querySelector<HTMLElement>('.went')!;
  expect(went.textContent).toBe('Close');
  expect(went.querySelector<HTMLElement>('.boxHost')!.inert).toBe(true);
  expect(went.ariaHidden).toBe('true');
  // By the clock: the browser of a page nobody sees never says that it has faded, and the figures on it are from before.
  vi.advanceTimersByTime(500);
  expect(page.querySelector('.went')).toBeNull();
  glide.finish();
  expect(runs.filter((r) => r.state === 'running' && r.el.isConnected)).toEqual([]);
});

it('tells a box that it went away from under the pointer, and leaves one alone that is still there', () => {
  stand({ book1: { x: 0, y: 0, w: 200, h: 400 }, chart1: { x: 200, y: 0, w: 600, h: 400 } });
  const button = box('book1').querySelector('button')!,
    left = vi.fn();
  button.addEventListener('pointerout', left);
  // Nothing is laid out here, so a box is where its style says.
  box('book1').getBoundingClientRect = () => new DOMRect(...Object.values(seen('book1')));
  const over = (): void => void button.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 50, clientY: 50 }));
  over();
  stand({ book1: { x: 0, y: 0, w: 300, h: 400 }, chart1: { x: 300, y: 0, w: 500, h: 400 } });
  expect(left).not.toHaveBeenCalled();
  stand({ book1: { x: 600, y: 0, w: 200, h: 400 }, chart1: { x: 0, y: 0, w: 600, h: 400 } });
  expect(left).toHaveBeenCalledTimes(1);
});

it('sets out when the heavy pictures are drawn, and takes no press on an order before the new desk was seen', () => {
  first();
  stand({ chart1: WIDE, ticket1: SMALL }, true, false, false);
  draw(600);
  expect(press('ticket1')).toEqual(['pointerup']);
  draw(300);
  expect(runs.map((r) => r.at)).toEqual(runs.map(() => 0));
  expect(runs.every((r) => r.state === 'running')).toBe(true);
  pass(GLIDE);
  expect(wayOf('ticket1')).toBeUndefined();
  expect(press('ticket1')).toEqual(['pointerup']);
  pass(MEANT - GLIDE + 1);
  expect(press('ticket1')).toEqual(ALL);
  // Nobody glides here, and the picture is as late.
  calm = true;
  stand({ chart1: LEFT, ticket1: RIGHT }, true, false, false);
  draw(600);
  expect(press('ticket1')).toEqual(['pointerup']);
  draw(10);
  pass(MEANT + 1);
  expect(press('ticket1')).toEqual(ALL);
});

it('stands at once when the machine is too slow to show the way', () => {
  first();
  stand({ chart1: WIDE, ticket1: SMALL });
  for (const ms of [16, 16, 16]) draw(ms);
  expect(wayOf('chart1')).toBeDefined();
  draw(140);
  expect(wayOf('chart1')).toBeUndefined();
});

it('waits for a finger that came down before it set out', () => {
  first();
  stand({ chart1: WIDE, ticket1: SMALL }, true, false, false);
  const button = box('chart1').querySelector('button')!;
  button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  pass(2000);
  expect(runs.map((r) => r.at)).toEqual(runs.map(() => 0));
  button.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
  pass(GLIDE + 20);
  expect(wayOf('chart1')).toBeUndefined();
});
