// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
  let frames: FrameRequestCallback[];
  let now: number;

  beforeEach(() => {
    document.body.innerHTML = '';
    stubCanvas();
    frames = [];
    now = 1_000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: false })),
    );
    vi.stubGlobal(
      'requestAnimationFrame',
      vi.fn((cb: FrameRequestCallback) => {
        frames.push(cb);
        return frames.length;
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

  it('lets clicks pass straight through once the desk stands and keeps pointerEvents auto while waiting', () => {
    const way = openWay();
    try {
      way.go('in', () => {
        // Desk boxes not mounted yet -> waiting state must block blind clicks without blacking out the screen.
      });
      const over = document.body.querySelector<HTMLDivElement>('div:has(> canvas)')!;
      expect(over.style.pointerEvents).toBe('auto');

      mountFakeDesk();
      now += 16;
      frames.shift()!(now);
      // Once the desk visibly stands under the non-blocking hairline, clicks hit what is seen there.
      expect(over.style.pointerEvents).toBe('none');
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
      while (!over.hidden && frames.length > 0 && firstFrames < 80) {
        now += 16;
        frames.shift()!(now);
        firstFrames += 1;
      }
      expect(over.hidden).toBe(true);
      expect(firstFrames).toBeGreaterThanOrEqual(35);

      // Repeat visit
      frames.length = 0;
      way.go('in', () => {});
      let repeatFrames = 0;
      while (!over.hidden && frames.length > 0 && repeatFrames < 30) {
        now += 16;
        frames.shift()!(now);
        repeatFrames += 1;
      }
      expect(over.hidden).toBe(true);
      expect(repeatFrames).toBeGreaterThanOrEqual(4);
      expect(repeatFrames).toBeLessThanOrEqual(8);
    } finally {
      way.close();
    }
  });
});
