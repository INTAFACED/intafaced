// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { way as moves } from './base/way';
import { openWay } from './desk-way';

const partial = <T>(some: Partial<T>): T => some as T;

function stubCanvas() {
  const ctx = partial<CanvasRenderingContext2D>({
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    beginPath: vi.fn(),
    roundRect: vi.fn(),
    setLineDash: vi.fn(),
    createLinearGradient: vi.fn(() => partial<CanvasGradient>({ addColorStop: vi.fn() })),
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineDashOffset: 0,
    globalCompositeOperation: 'source-over',
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx);
  if (typeof globalThis.Path2D === 'undefined') {
    vi.stubGlobal(
      'Path2D',
      class {
        rect() {}
        arc() {}
        moveTo() {}
        lineTo() {}
      },
    );
  }
  return ctx;
}

function mountFakeDesk() {
  const root = document.createElement('div');
  root.className = 'summit';
  const mkBox = (kind: string, x: number, y: number, w: number, h: number) => {
    const box = document.createElement('div');
    box.className = 'box';
    box.dataset.box = kind;
    const panel = document.createElement('div');
    panel.className = 'panel';
    panel.getBoundingClientRect = () => new DOMRect(x, y, w, h);
    const row = document.createElement('div');
    row.className = 'head';
    row.getBoundingClientRect = () => new DOMRect(x, y, w, 24);
    panel.append(row);
    box.append(panel);
    return box;
  };
  root.append(mkBox('chart', 0, 0, 600, 400), mkBox('ticket', 600, 0, 300, 400), mkBox('positions', 0, 400, 900, 200));
  document.body.append(root);
  return root;
}

describe('openWay (instant Desk entry)', () => {
  let frames: Map<number, FrameRequestCallback>;
  let nextFrameId: number;
  let now: number;

  const tick = () => {
    const first = frames.entries().next();
    if (first.done) return false;
    frames.delete(first.value[0]);
    now += 16;
    first.value[1](now);
    return true;
  };

  beforeEach(() => {
    document.body.innerHTML = '';
    stubCanvas();
    frames = new Map();
    nextFrameId = 1;
    now = 1_000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: false })),
    );
    vi.stubGlobal(
      'requestAnimationFrame',
      vi.fn((cb: FrameRequestCallback) => {
        const id = nextFrameId++;
        frames.set(id, cb);
        return id;
      }),
    );
    vi.stubGlobal(
      'cancelAnimationFrame',
      vi.fn((id: number) => {
        frames.delete(id);
      }),
    );
    Object.defineProperty(window, 'innerWidth', { value: 1200, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true });
    Object.defineProperty(window, 'devicePixelRatio', { value: 1, configurable: true });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  it('mounts the desk synchronously at t=0 and lets an early keypress pass through unswallowed', () => {
    const way = openWay();
    const received: string[] = [];
    const onDeskKey = (e: KeyboardEvent) => {
      if (!e.defaultPrevented) received.push(e.key);
    };
    window.addEventListener('keydown', onDeskKey);
    try {
      let mounted = false;
      const started = way.go('in', () => {
        mounted = true;
        mountFakeDesk();
      });
      expect(started).toBe(true);
      expect(mounted).toBe(true);
      const over = document.body.querySelector<HTMLDivElement>('div:has(> canvas)')!;
      expect(over.hidden).toBe(false);

      const ev = new KeyboardEvent('keydown', { key: 'b', cancelable: true });
      window.dispatchEvent(ev);
      expect(ev.defaultPrevented).toBe(false);
      expect(received).toEqual(['b']);
      expect(over.hidden).toBe(true);
    } finally {
      window.removeEventListener('keydown', onDeskKey);
      way.close();
    }
  });

  it('swallows a queued press before first paint and lets clicks pass through after two painted frames', () => {
    const way = openWay();
    let clickedUnderneath = false;
    try {
      way.go('in', () => {
        const desk = mountFakeDesk();
        desk.addEventListener('pointerdown', () => {
          clickedUnderneath = true;
        });
      });
      const over = document.body.querySelector<HTMLDivElement>('div:has(> canvas)')!;
      // Immediately after t=0 mount (before browser paints), pointerEvents must stay 'auto' so a double-click cannot hit unseen controls.
      expect(over.style.pointerEvents).toBe('auto');
      const early = new PointerEvent('pointerdown', { clientX: 100, clientY: 500, bubbles: true, cancelable: true });
      over.dispatchEvent(early);
      expect(early.defaultPrevented).toBe(true);
      expect(clickedUnderneath).toBe(false);
      expect(over.hidden).toBe(true);

      // Start again and let 2 distinct animation frames paint: after frame 1 still 'auto', after frame 2 flips to 'none'.
      way.go('in', () => {});
      expect(over.style.pointerEvents).toBe('auto');
      tick();
      expect(over.style.pointerEvents).toBe('auto');
      tick();
      expect(over.style.pointerEvents).toBe('none');
    } finally {
      way.close();
    }
  });

  it('ignores synthetic resize inside change(), cancels prior animation loops on rapid switches, and ends on a real viewport resize', () => {
    const way = openWay();
    try {
      // Simulate openSize() dispatching synthetic `resize` synchronously during change(): must NOT throw or cancel the animation.
      const started = way.go('in', () => {
        window.dispatchEvent(new Event('resize'));
        mountFakeDesk();
      });
      expect(started).toBe(true);
      const over = document.body.querySelector<HTMLDivElement>('div:has(> canvas)')!;
      expect(over.hidden).toBe(false);
      expect(frames.size).toBe(1);

      way.go('out', () => window.dispatchEvent(new Event('resize')));
      way.go('in', () => {});
      // Previous rAF handles were cancelled, leaving exactly 1 active frame callback.
      expect(frames.size).toBe(1);
      expect(over.hidden).toBe(false);

      // Same-size synthetic resize keeps running; real viewport resize ends cleanly.
      window.dispatchEvent(new Event('resize'));
      expect(over.hidden).toBe(false);
      Object.defineProperty(window, 'innerWidth', { value: 1600, configurable: true });
      window.dispatchEvent(new Event('resize'));
      expect(over.hidden).toBe(true);
      expect(frames.size).toBe(0);
    } finally {
      way.close();
    }
  });

  it('gives first visit its full outward welcoming moment (~760ms) and repeat visits a crisp ~85ms hairline', () => {
    const way = openWay();
    try {
      // First visit
      way.go('in', () => {
        mountFakeDesk();
      });
      const over = document.body.querySelector<HTMLDivElement>('div:has(> canvas)')!;
      let firstFrames = 0;
      while (!over.hidden && firstFrames < 80 && tick()) firstFrames += 1;
      expect(over.hidden).toBe(true);
      expect(firstFrames).toBeGreaterThanOrEqual(35);

      // Repeat visit
      way.go('in', () => {});
      let repeatFrames = 0;
      while (!over.hidden && repeatFrames < 30 && tick()) repeatFrames += 1;
      expect(over.hidden).toBe(true);
      expect(repeatFrames).toBeGreaterThanOrEqual(4);
      expect(repeatFrames).toBeLessThanOrEqual(8);
    } finally {
      way.close();
    }
  });

  /** Whether somebody's press on this desk, or their keyboard, still reaches anything on it. */
  const hears = (desk: HTMLElement): string[] => {
    const button = document.createElement('button'),
      heard: string[] = [];
    desk.querySelector('.panel')!.append(button);
    button.focus();
    if (document.activeElement === button) heard.push('focus');
    for (const kind of ['pointerdown', 'mousedown', 'mouseup', 'click']) {
      button.addEventListener(kind, () => heard.push(kind));
      button.dispatchEvent(new MouseEvent(kind, { bubbles: true, cancelable: true, clientX: 900, clientY: 900 }));
    }
    button.remove();
    return heard;
  };
  const ALL = ['focus', 'pointerdown', 'mousedown', 'mouseup', 'click'];

  /** Home with its button Desk, and what the app does when it goes there: the desk stays in the page, hidden. */
  const goHome = (way: ReturnType<typeof openWay>, desk: HTMLElement) => {
    return way.go('out', () => {
      desk.style.setProperty('display', 'none', 'important');
      document.body.insertAdjacentHTML('beforeend', '<main class="glass"><button class="door"></button></main>');
    });
  };

  // Catches: the desk of now lay in a frame of its own from one day to the next, the app hid that, and nothing folded away any more.
  it.each(['itself', 'the frame it lies in'])('stands the desk over Home while it folds away, and leaves %s as the app hid it', (what) => {
    const way = openWay();
    try {
      const desk = mountFakeDesk(),
        frame = document.createElement('div');
      if (what !== 'itself') {
        desk.replaceWith(frame);
        frame.append(desk);
      }
      const hidden = what === 'itself' ? desk : frame;
      expect(goHome(way, hidden)).toBe(true);
      const over = document.body.querySelector<HTMLDivElement>('div:has(> canvas)')!;
      expect(hidden.style.display).toBe('');
      // Catches: for 0.4 seconds two buttons "Close all" were there, the one of Home and the one of the desk that leaves.
      expect(desk.getAttribute('aria-hidden')).toBe('true');
      let painted = 0;
      while (!over.hidden && painted < 60 && tick()) painted += 1;
      expect(over.hidden).toBe(true);
      expect(painted).toBeGreaterThanOrEqual(20);
      expect(painted).toBeLessThanOrEqual(30);
      expect(hidden.getAttribute('style')).toBe('display: none !important;');
      expect([desk.className, desk.hasAttribute('aria-hidden')]).toEqual(['summit', false]);
    } finally {
      way.close();
    }
  });

  // Catches: a press meant for Home reached "Close" on the desk that was just folding away, or Enter pressed a button that nobody saw any more.
  it('a desk that folds away takes no press and keeps no keyboard', () => {
    const way = openWay();
    try {
      const desk = mountFakeDesk(),
        chosen = document.createElement('button');
      expect(hears(desk)).toEqual(ALL);
      desk.append(chosen);
      chosen.focus();
      expect(document.activeElement).toBe(chosen);
      // The press that leads Home is half a second old: this isn't the second half of a double one.
      now += 500;
      goHome(way, desk);
      now += 500;
      expect(document.activeElement).not.toBe(chosen);
      expect(hears(desk)).toEqual([]);
    } finally {
      way.close();
    }
  });

  // Catches: the page took Home's size while the desk still stood, so one press on Home styled and laid the whole desk out twice, once at a size nobody sees.
  it('keeps the size and the look of the desk from the moment the page takes the size of Home, and gives them back', () => {
    const way = openWay(),
      page = document.body;
    page.style.zoom = '0.8';
    try {
      const desk = mountFakeDesk(),
        held = () => [Number(desk.style.zoom), desk.style.getPropertyValue('--vw')];
      let first: unknown = null;
      // The desk's own listener, or anybody else's, may measure the page as soon as it hears of the size.
      const measures = (): void => void (first ??= held());
      window.addEventListener('resize', measures);
      const seen: unknown[] = [];
      way.go('out', () => {
        seen.push(held());
        page.style.zoom = '0.5';
        window.dispatchEvent(new Event('resize'));
        seen.push(held());
        desk.style.setProperty('display', 'none', 'important');
        document.body.insertAdjacentHTML('beforeend', '<main class="glass"><button class="door"></button></main>');
      });
      window.removeEventListener('resize', measures);
      const kept = [1.6, 'calc(1vw / 0.8)'];
      expect(seen).toEqual([[0, ''], kept]);
      expect(first).toEqual(kept);
      expect(held()).toEqual(kept);
      expect(desk.className).toBe('summit leaving anew');
      const over = document.body.querySelector<HTMLDivElement>('div:has(> canvas)')!;
      for (let i = 0; i < 60 && !over.hidden; i += 1) tick();
      expect(over.hidden).toBe(true);
      expect([...held(), desk.className]).toEqual([0, '', 'summit']);
      expect(desk.getAttribute('style')).toBe('display: none !important;');
    } finally {
      page.style.removeProperty('zoom');
      way.close();
    }
  });

  // Catches: a desk that doesn't stay over Home would come back at the wrong size, or deaf to every press.
  it.each(['nothing hid it', 'the change failed'])('leaves nothing on the desk when %s', (what) => {
    const way = openWay();
    try {
      const desk = mountFakeDesk(),
        change = (): void => {
          document.body.style.zoom = '0.5';
          window.dispatchEvent(new Event('resize'));
          expect(Number(desk.style.zoom)).toBe(2);
          if (what === 'the change failed') throw new Error(what);
        };
      if (what === 'the change failed') expect(() => way.go('out', change)).toThrow(what);
      else way.go('out', change);
      expect([desk.className, desk.getAttribute('style') ?? '', hears(desk)]).toEqual(['summit', '', ALL]);
      // A size that changes later is no longer the way's business.
      window.dispatchEvent(new Event('resize'));
      expect(desk.style.zoom).toBe('');
    } finally {
      document.body.style.removeProperty('zoom');
      way.close();
    }
  });

  // Catches: the desk of a recorded trade was gone before its result had come, and for a moment nobody saw anything but an empty Home.
  it.each([
    ['as soon as the result is there', true],
    ['after two seconds, if it never comes', false],
  ])('keeps the desk until what it is told to wait for stands, and lets it go %s', (_, comes) => {
    const way = openWay();
    try {
      const desk = mountFakeDesk(),
        change = vi.fn(() => {
          desk.style.setProperty('display', 'none', 'important');
          document.body.insertAdjacentHTML('beforeend', '<main class="glass"><button class="door"></button></main>');
        });
      expect(way.go('out', change, '.glass .result')).toBe(true);
      const over = document.body.querySelector<HTMLDivElement>('div:has(> canvas)')!,
        gone = () => desk.style.clipPath;
      tick();
      const whole = gone();
      for (let i = 1; i < 50; i += 1) tick();
      // Neither a key nor a press lets anybody look below it yet.
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
      over.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
      expect([over.hidden, desk.style.display, gone(), moves.runs]).toEqual([false, '', whole, true]);
      if (comes) document.querySelector('.glass')!.insertAdjacentHTML('beforeend', '<div class="result"></div>');
      let painted = 0;
      while (!over.hidden && painted < 160 && tick()) painted += 1;
      const wait = comes ? 0 : 2_000 / 16 - 50;
      expect(painted).toBeGreaterThanOrEqual(20 + Math.floor(wait));
      expect(painted).toBeLessThanOrEqual(32 + Math.ceil(wait));
      expect([over.hidden, desk.style.display, moves.runs]).toEqual([true, 'none', false]);
      expect(change).toHaveBeenCalledTimes(1);
    } finally {
      way.close();
    }
  });

  // Catches: whoever asked for less movement saw Home without the result they were waiting for (2.6 s of it on a busy machine).
  it('with less movement asked for, keeps the whole desk until the result stands, and then it is gone', () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: true })),
    );
    const way = openWay();
    try {
      const desk = mountFakeDesk(),
        change = vi.fn(() => {
          desk.style.setProperty('display', 'none', 'important');
          document.body.insertAdjacentHTML('beforeend', '<main class="glass"><button class="door"></button></main>');
        });
      expect(way.go('out', change, '.glass .result')).toBe(true);
      for (let i = 0; i < 30; i += 1) tick();
      expect([desk.style.display, desk.style.clipPath, moves.runs]).toEqual(['', '', true]);
      document.querySelector('.glass')!.insertAdjacentHTML('beforeend', '<div class="result"></div>');
      tick();
      expect([desk.style.display, moves.runs, frames.size]).toEqual(['none', false, 0]);
      expect(change).toHaveBeenCalledTimes(1);
    } finally {
      way.close();
    }
  });

  // Catches: the second half of a double press landed on whatever stands there after the first one led away.
  it('takes a double press for one, and a press somewhere else or later for a press', () => {
    const way = openWay();
    try {
      const at = (x: number, kind = 'mousedown') => new MouseEvent(kind, { bubbles: true, cancelable: true, clientX: x, clientY: 20 });
      window.dispatchEvent(new PointerEvent('pointermove', { clientX: 40, clientY: 20 }));
      goHome(way, mountFakeDesk());
      const presses = vi.fn();
      document.body.addEventListener('mousedown', presses);
      now += 200;
      document.body.dispatchEvent(at(42));
      expect(presses).not.toHaveBeenCalled();
      document.body.dispatchEvent(at(400));
      now += 200;
      document.body.dispatchEvent(at(42));
      expect(presses).toHaveBeenCalledTimes(2);
    } finally {
      way.close();
    }
  });

  it('draws no line and returns false when prefers-reduced-motion is active', () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: true })),
    );
    const way = openWay();
    try {
      const change = vi.fn();
      const started = way.go('in', change);
      const over = document.body.querySelector<HTMLDivElement>('div:has(> canvas)')!;
      expect(started).toBe(false);
      expect(change).not.toHaveBeenCalled();
      expect(over.hidden).toBe(true);
      expect(frames.size).toBe(0);
    } finally {
      way.close();
    }
  });
});
