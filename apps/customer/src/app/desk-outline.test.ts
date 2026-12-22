// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BOOT_SCRIPT } from './boot';
import { DESK_OUTLINE_KEY, keepDeskOutline } from './desk-outline';

const html = document.documentElement;
const outline = () => document.getElementById('desk-outline');
const root = () => document.getElementById('root')!;
const DESK = `<div class="pd-room" data-box="0,0,1440,900">
  <div class="pd-slot" data-panel="chart" data-box="4,52,1000,840"><div class="pd-panel" data-box="4,52,1000,840"></div></div>
  <div class="pd-slot" data-panel="order" data-box="1008,52,428,840"><div class="pd-panel" data-box="1008,52,428,840"></div></div>
</div>`;

const hidden = () => vi.waitFor(() => expect(root().style.visibility).toBe('hidden'));
let frames: FrameRequestCallback[] = [];
const frameAsked = () => vi.waitFor(() => expect(frames).not.toEqual([]));
const nextFrame = () => frames.splice(0).forEach((run) => run(0));

function open(address: string, width = 1440) {
  outline()?.remove();
  html.removeAttribute('data-boot');
  history.replaceState(null, '', address);
  vi.stubGlobal('innerWidth', width);
  vi.stubGlobal('innerHeight', 900);
  vi.stubGlobal('matchMedia', (query: string) =>
    Object.assign(new EventTarget(), { matches: width >= Number(/min-width: (\d+)px/.exec(query)?.[1]) }),
  );
  document.body.innerHTML = '<div id="boot-frame"></div><div id="root"></div>';
  new Function(BOOT_SCRIPT)();
}

function drawDesk() {
  root().innerHTML = DESK;
  for (const part of root().querySelectorAll<HTMLElement>('[data-box]')) {
    const [x, y, width, height] = part.dataset.box!.split(',').map(Number);
    part.getBoundingClientRect = () => new DOMRect(x, y, width, height);
  }
}

function leaveTheDesk() {
  open('/trade/futures');
  drawDesk();
  keepDeskOutline();
  frames = [];
}

beforeEach(() => {
  frames = [];
  localStorage.clear();
  vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => frames.push(run));
});
afterEach(() => {
  window.dispatchEvent(new Event('error'));
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the desk outline', () => {
  // Catches: the last desk's outline staying over the live desk, so a trader presses a picture; it runs before the app does, where no other test reaches.
  it('draws the panels where they were left, before the app, and gives way two frames after the desk stands', async () => {
    leaveTheDesk();
    open('/trade/futures');
    const drawn = [...outline()!.children].map((part) => {
      const { left, top, width, height } = (part as HTMLElement).style;
      return [left, top, width, height].join(' ');
    });
    expect(drawn).toEqual(['0px 0px 1440px 900px', '4px 52px 1000px 840px', '1008px 52px 428px 840px']);
    expect(outline()!.textContent, 'no price or balance from the last visit').toBe('');
    root().innerHTML = '<header>intafaced</header><div class="room-loading" role="status">Opening room…</div>';
    await hidden();
    expect(outline()).not.toBeNull();
    expect(frames).toEqual([]);
    drawDesk();
    await frameAsked();
    nextFrame();
    expect(outline()).not.toBeNull();
    nextFrame();
    expect(outline()).toBeNull();
    expect(root().style.visibility).toBe('');
  });

  // Catches: a balance, a position or a market kept on a shared computer in the outline's memory; the memory is untyped text.
  it('keeps nothing about the account: only sizes and the look of the surfaces', () => {
    leaveTheDesk();
    const kept = JSON.parse(localStorage.getItem(DESK_OUTLINE_KEY)!);
    expect(Object.keys(kept).sort()).toEqual(['height', 'layout', 'panels', 'room', 'width']);
    for (const surface of [kept.room, ...kept.panels]) {
      expect(Object.keys(surface).sort()).toEqual(['box', 'look']);
      expect(Object.keys(surface.look).sort()).toEqual(['backgroundColor', 'backgroundImage', 'borderRadius', 'boxShadow']);
    }
  });

  // Catches: yesterday's panels drawn over a phone, another layout, another screen or an opened dialog; every address and size is valid.
  it.each([
    ['another window size', '/trade/futures', 1600],
    ['a phone', '/trade/futures', 390],
    ['another layout', '/trade/futures?layout=scalping', 1440],
    ['an address that opens a dialog', '/trade/futures?open=alerts', 1440],
    ['another screen', '/trade/convert', 1440],
  ])('draws nothing for %s', (_why, address, width) => {
    leaveTheDesk();
    open(address, width);
    expect(outline()).toBeNull();
  });

  // Catches: a damaged memory that stops the page before the app has loaded; the text is read outside every schema.
  it.each(['{not json', '{}', '{"width":1440,"height":900,"room":{"look":{}},"panels":[]}'])(
    'draws nothing from a broken memory: %s',
    (kept) => {
      localStorage.setItem(DESK_OUTLINE_KEY, kept);
      open('/trade/futures');
      expect(outline()).toBeNull();
    },
  );

  // Catches: an error message, a lost connection or the sign-in screen hidden behind the outline for eight seconds.
  it.each([
    ['an error message', '<div class="room-loading"></div><p role="alert">This part did not open.</p>'],
    ['the reconnecting line', '<div role="status" aria-busy="true"></div><p data-venue-reconnecting>Reconnecting</p>'],
    ['a screen that is not the desk', '<main><h1>Sign in</h1></main>'],
  ])('gives way to %s', async (_what, screen) => {
    leaveTheDesk();
    open('/trade/futures');
    expect(outline()).not.toBeNull();
    root().innerHTML = screen;
    await frameAsked();
    nextFrame();
    nextFrame();
    expect(outline()).toBeNull();
    expect(root().style.visibility).toBe('');
  });

  // Catches: a blank flash between the outline and the desk, when a passing header or a failed picture counts as the finished screen.
  it('stays through a passing moment without a loading state, a header alone, and a picture that fails', async () => {
    leaveTheDesk();
    open('/trade/futures');
    root().innerHTML = '<header>intafaced</header><main><p>Trade</p></main>';
    await frameAsked();
    nextFrame();
    root().innerHTML = '<header>intafaced</header><main></main>';
    nextFrame();
    root().append(new Image());
    root().querySelector('img')!.dispatchEvent(new Event('error'));
    expect(outline()).not.toBeNull();
  });

  // Catches: a trader left in front of a dead outline after the app's own files failed to load; nothing in the app runs then to take it away.
  it('gives way when the app fails to load, and after eight seconds whatever happens', () => {
    leaveTheDesk();
    open('/trade/futures');
    window.dispatchEvent(new Event('error'));
    expect(outline()).toBeNull();
    vi.useFakeTimers({ now: new Date('2026-01-05T00:00:00Z') });
    open('/trade/futures');
    vi.advanceTimersByTime(7999);
    expect(outline()).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(outline()).toBeNull();
  });
});
