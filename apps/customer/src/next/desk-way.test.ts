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

  it('blocks blind clicks while opaque and reveals the desk instead of clicking unseen controls', () => {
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
      expect(over.style.pointerEvents).toBe('auto');

      const ev = new PointerEvent('pointerdown', { clientX: 100, clientY: 500, bubbles: true, cancelable: true });
      over.dispatchEvent(ev);
      expect(ev.defaultPrevented).toBe(true);
      expect(clickedUnderneath).toBe(false);
      expect(over.hidden).toBe(true);
    } finally {
      way.close();
    }
  });

  it('still runs multiple reveal frames over at least 140ms even after a slow 300ms mount', () => {
    const way = openWay();
    try {
      way.go('in', () => {
        now += 300;
        mountFakeDesk();
      });
      const over = document.body.querySelector<HTMLDivElement>('div:has(> canvas)')!;
      let painted = 0;
      while (!over.hidden && frames.length > 0 && painted < 30) {
        now += 16;
        const cb = frames.shift()!;
        cb(now);
        painted += 1;
      }
      expect(over.hidden).toBe(true);
      expect(painted).toBeGreaterThanOrEqual(7);
    } finally {
      way.close();
    }
  });

  it('lets clicks pass through once the pointer rests over a revealed region', () => {
    const way = openWay();
    try {
      way.go('in', () => {
        mountFakeDesk();
      });
      const over = document.body.querySelector<HTMLDivElement>('div:has(> canvas)')!;
      // Advance ~130ms so the ticket panel (turn 2, begins at 52ms) is revealed.
      for (let i = 0; i < 8 && frames.length > 0; i++) {
        now += 16;
        frames.shift()!(now);
      }
      window.dispatchEvent(new PointerEvent('pointermove', { clientX: 700, clientY: 10 }));
      expect(over.style.pointerEvents).toBe('none');
    } finally {
      way.close();
    }
  });
});
