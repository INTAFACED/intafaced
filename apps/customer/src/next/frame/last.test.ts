// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FRAME } from '../base/first-picture';
import { sizeAhead } from '../base/size';
import first from './first';
import last, { shape, type Shown } from './last';
import { sign, size } from './sign';

const ANN = '0f6c1c5e-0000-4000-8000-00000000000a',
  BEN = '0f6c1c5e-0000-4000-8000-00000000000b';
const nameOf = (who: string | null) => `intafaced.next.${who ?? 'visitor'}.last-picture`;
const boxOf = (name: string) => `.box:not([hidden])[data-box="${name}"]`;
const kept = (who: string | null, is: Partial<Shown> = {}) => {
  const one: Shown = {
    at: Date.now() - 60_000,
    sign: sign(who),
    market: 'BTC-PERP',
    boxes: [
      { is: boxOf('account1'), at: [0, 0.1, 0.2, 0.3], words: 40 },
      { is: boxOf('book1'), at: [0.5, 0.1, 0.2, 0.3], words: 100 },
    ],
    foot: [0, 0.97, 1, 0.03],
    in: ['store', `/last-picture/${who ?? 'nobody'}`],
    ...is,
  };
  localStorage.setItem(nameOf(who), JSON.stringify(one));
};
/** Files that aren't there any more. */
const gone = new Set<string>();
const picture = () => document.getElementById(FRAME)?.shadowRoot?.querySelector<HTMLImageElement>('img[src^="blob:"]') ?? null;
const turn = () => vi.advanceTimersByTimeAsync(5);
/** Opens the page. What it returns is the server saying who this is. */
const open = (page: 'desk' | 'home' | 'phone' = 'desk') => {
  document.getElementById(FRAME)?.remove();
  document.body.innerHTML = '<div id="root"></div>';
  const asked: { tell?: (userId: string | null) => void } = {};
  first({ page, sheets: [], asked, last: '/last.js', version: 'one' });
  last(window.__ifcFrame!);
  return async (userId: string | null) => {
    asked.tell!(userId);
    await turn();
  };
};
const box = (is: string, words: number, at = is === 'account1' ? [0, 0.1, 0.2, 0.3] : [0.5, 0.1, 0.2, 0.3]) =>
  `<div class="box" data-box="${is}" data-at="${at.join()}"><div class="boxHost"><section class="panel">${'7'.repeat(words)}</section></div></div>`;
/** The real desk comes. */
const stand = async (inside: string) => {
  document.getElementById('root')!.innerHTML = `<div class="summit">${inside}</div>`;
  await turn();
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('requestAnimationFrame', (draw: () => void) => draw());
  for (const side of ['clientWidth', 'clientHeight', 'offsetWidth'])
    Object.defineProperty(HTMLElement.prototype, side, { configurable: true, get: () => 900 });
  HTMLImageElement.prototype.decode = () => Promise.resolve();
  // The browser's own store: what lies there is its name here.
  vi.stubGlobal('caches', { match: (file: string) => Promise.resolve(gone.has(file) ? undefined : { blob: () => Promise.resolve(file) }) });
  vi.spyOn(URL, 'createObjectURL').mockImplementation((file) => `blob:${String(file)}`);
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const [x = 0, y = 0, w = 0, h = 0] = (this.getAttribute('data-at') ?? '').split(',').map(Number);
    return new DOMRect(x * innerWidth, y * innerHeight, w * innerWidth, h * innerHeight);
  });
  localStorage.clear();
  sessionStorage.clear();
  gone.clear();
  sizeAhead('desk');
  localStorage.setItem(`intafaced.next.${ANN}.last-seen`, '{}');
});
afterEach(() => {
  document.getElementById(FRAME)?.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

// Catches: somebody's screen before the server has said that it is them, or in front of somebody else or of nobody.
it('shows a person their last screen once the server has said that it is them, and nobody else', async () => {
  kept(ANN);
  let said = open();
  await turn();
  expect(picture()).toBeNull();
  await said(ANN);
  expect(picture()?.src).toContain(ANN);

  for (const other of [BEN, null]) {
    said = open();
    await said(other);
    expect(picture()).toBeNull();
  }
  // Each has their own.
  kept(BEN);
  said = open();
  await said(BEN);
  expect(picture()?.src).toContain(BEN);
});

// Catches: a picture of another desk, another market or another window, of last month, and amounts that somebody hid.
it.each<[string, Partial<Shown>, (() => void)?]>([
  ['another desk', { sign: 'x' }],
  ['another market', { market: 'ETH-PERP' }],
  ['last month', { at: Date.now() - 30 * 24 * 3_600_000 }],
  ['a hidden sum', {}, () => localStorage.setItem('intafaced.customer.view.v1', '{"theme":"dark","hideBalances":true}')],
  ['a sign-out in another tab', {}, () => localStorage.removeItem(nameOf(ANN))],
  ['another account in another tab', {}, () => kept(ANN, { in: ['store', '/last-picture/copy'] })],
])('shows none of %s', async (_, is, change) => {
  kept(ANN, is);
  const said = open();
  change?.();
  await said(ANN);
  expect(picture()).toBeNull();
});

it('goes on without one when the browser has thrown the file away', async () => {
  kept(ANN);
  gone.add(`/last-picture/${ANN}`);
  await open()(ANN);
  expect(picture()).toBeNull();
  expect(document.getElementById(FRAME)).not.toBeNull();
});

// Catches: old figures that stay over live ones, a live box that is covered because the picture is of another place, and a foot that says nothing of their age.
it('goes box by box as each real one is as full, and the foot last', async () => {
  kept(ANN);
  await open()(ANN);
  await stand(box('account1', 10) + box('book1', 0));
  const spot = (at: Shown['foot']) => shape([at]).slice('polygon('.length, -1);
  expect(picture()!.style.clipPath).toContain(spot([0, 0.1, 0.2, 0.3]));
  expect(picture()!.style.clipPath).toContain(spot([0.5, 0.1, 0.2, 0.3]));
  const account = document.querySelector('[data-box=account1] .panel')!;
  account.innerHTML = `${'7'.repeat(40)}<span class="muted">Reading…</span>`;
  await vi.advanceTimersByTimeAsync(60);
  expect(picture()!.style.clipPath).toContain(spot([0, 0.1, 0.2, 0.3]));
  account.textContent = '7'.repeat(40);
  await vi.advanceTimersByTimeAsync(60);
  expect(picture()!.style.clipPath).not.toContain(spot([0, 0.1, 0.2, 0.3]));
  expect(picture()!.style.clipPath).toContain(spot([0, 0.97, 1, 0.03]));
  document.querySelector('[data-box=book1] .panel')!.textContent = '7'.repeat(90);
  await vi.advanceTimersByTimeAsync(60);
  expect(picture()).toBeNull();

  await open()(ANN);
  await stand(box('account1', 0, [0.3, 0.3, 0.2, 0.3]) + box('book1', 0));
  expect(picture()!.style.clipPath).not.toContain(spot([0, 0.1, 0.2, 0.3]));
  // A box that has less to say today doesn't stay covered.
  await vi.advanceTimersByTimeAsync(2_100);
  expect(picture()).toBeNull();
});

/** The real Home comes, with its glass. */
const home = (inside: string, sheet = '') =>
  (document.getElementById('root')!.innerHTML =
    `<canvas class="pool" width="1"></canvas><div class="glass"><header>Bar</header><main class="home">${inside}</main>${sheet}</div>`);
// Catches: somebody's Home before anybody has said that it is them, the desk's picture there or Home's in another room, one of a window that was wider,
// and one that comes late, in front of the app's own words.
it('shows Home there, by the same rules, and only before the app has words of its own', async () => {
  sizeAhead('home');
  const stands = `home ${size()}`,
    note = (is: Partial<Shown> = {}) =>
      localStorage.setItem(
        nameOf(ANN).replace('last-', 'home-'),
        JSON.stringify({
          at: Date.now() - 60_000,
          sign: stands,
          boxes: [{ is: '.home > .hero', at: [0, 0.1, 0.5, 0.3], words: 40 }],
          foot: [0.8, 0, 0.1, 0.06],
          in: ['store', `/last-picture/home`],
          ...is,
        }),
      );
  kept(ANN);
  await open('home')(ANN);
  expect(picture()).toBeNull();
  note();
  history.replaceState(null, '', '/money');
  await open('home')(ANN);
  expect(picture()).toBeNull();
  history.replaceState(null, '', '/');
  note({ sign: stands.replace('home', 'phone') });
  await open('home')(ANN);
  expect(picture()).toBeNull();
  note();
  await open('home')(BEN);
  expect(picture()).toBeNull();
  let said = open('home');
  await turn();
  expect(picture()).toBeNull();
  await said(ANN);
  expect(picture()?.src).toContain('home');
  home('<section class="hero" data-at="0,0.1,0.5,0.3">Reading</section>');
  await vi.advanceTimersByTimeAsync(60);
  // Nothing of the frame is left beside it, and what it covers is only what isn't full.
  expect([...document.getElementById(FRAME)!.shadowRoot!.children].filter((one) => !one.matches('style, link'))).toEqual([picture()]);
  expect(picture()!.style.clipPath).not.toBe('');
  // The page's own glass was hidden behind it, and is seen where a part of it has gone.
  expect(document.getElementById(FRAME)!.childElementCount).toBe(0);
  document.querySelector('.hero')!.textContent = '7'.repeat(40);
  await vi.advanceTimersByTimeAsync(60);
  expect(picture()).toBeNull();

  said = open('home');
  document.getElementById('root')!.innerHTML = '<canvas class="pool"></canvas><div class="glass"><main class="home">Today</main></div>';
  await turn();
  await said(ANN);
  expect(picture()).toBeNull();
});

// Catches: a page on the phone that is uncovered while its parts still move each other down, because it is longer than its place in the picture.
it("covers the phone's page until that is as full, however long it is", async () => {
  const at: Shown['foot'] = [0, 0.1, 1, 0.7];
  sizeAhead('home');
  localStorage.setItem(
    nameOf(ANN).replace('last-', 'home-'),
    JSON.stringify({
      at: Date.now(),
      sign: `phone ${size()}`,
      boxes: [{ is: '.home', at, words: 100, long: true }],
      foot: [0.1, 0, 0.3, 0.1],
      in: ['store', '/last-picture/home'],
    }),
  );
  await open('phone')(ANN);
  const stands = (words: number) =>
    (document.getElementById('root')!.innerHTML =
      `<div class="ph"><div class="page"><canvas class="pool" width="1"></canvas><div class="home" data-at="0,0,1,2.4">${'7'.repeat(words)}</div></div></div>`);
  stands(30);
  await vi.advanceTimersByTimeAsync(60);
  expect(picture()!.style.clipPath).toContain(shape([at]).slice('polygon('.length, -1));
  stands(90);
  document.querySelector('.home')!.textContent = '7'.repeat(90);
  await vi.advanceTimersByTimeAsync(2_100);
  expect(picture()).toBeNull();
});

/** Their last Home on the phone, with a head, a hero and two cards that move each other, over the real one. */
const STRIPS: Shown['foot'][] = [
  [0, 0.1, 1, 0.3],
  [0, 0.4, 1, 0.2],
  [0, 0.6, 1, 0.2],
];
const phoneOf = async (cards: [words: string, y: number, h?: number][]) => {
  document.getElementById('root')!.innerHTML =
    `<div class="ph"><div class="page"><canvas class="pool" width="1"></canvas><div class="home" data-at="0,0,1,2.4"><header class="top"></header>${cards
      .map(([words, y, h]) => `<section data-at="0,${y},1,${h ?? 0.2}">${words}</section>`)
      .join('')}</div></div></div>`;
  await vi.advanceTimersByTimeAsync(60);
};
const covers = () => STRIPS.map((at) => !!picture()?.style.clipPath.includes(shape([at]).slice('polygon('.length, -1)));
const phoneStood = async () => {
  sizeAhead('home');
  const words = [40, 100, 100];
  localStorage.setItem(
    nameOf(ANN).replace('last-', 'home-'),
    JSON.stringify({
      at: Date.now(),
      sign: `phone ${size()}`,
      boxes: [
        {
          is: '.home',
          at: [0, 0.1, 1, 0.7],
          words: 240,
          inks: 0,
          long: true,
          cards: STRIPS.map((at, i) => ({ is: `.home > :nth-child(${i + 2})`, at, stood: at, words: words[i], inks: 0 })),
        },
      ],
      foot: [0, 0, 1, 0.1],
      in: ['store', '/last-picture/home'],
    }),
  );
  await open('phone')(ANN);
};
const of = (n: number) => '7'.repeat(n);
// Catches: a whole phone that stays an old picture because one card at its lower edge is still being read (#19963).
it('uncovers each card of the phone as soon as that one is there, whatever a lower one still reads', async () => {
  await phoneStood();
  await phoneOf([
    [of(40), 0.1, 0.3],
    [`${of(100)}<b>…</b>`, 0.4],
    [of(100), 0.6],
  ]);
  expect(covers()).toEqual([false, true, false]);
  document.querySelector('.home b')!.remove();
  await vi.advanceTimersByTimeAsync(20);
  expect(picture()).toBeNull();
});
// Catches: a hero whose curve or a sentence is still to come, seen without it; and a card that stands somewhere else, cut through by the edge of an old one.
it('keeps a card of the phone covered while a part of it is missing or it stands elsewhere, until all of them are there', async () => {
  await phoneStood();
  await phoneOf([
    [of(33), 0.1, 0.3],
    [of(100), 0.45],
    [`${of(100)}<b>…</b>`, 0.65],
  ]);
  expect(covers()).toEqual([true, true, true]);
  // Less to say than last time, and further down: that is how it is today.
  document.querySelector('.home b')!.remove();
  await vi.advanceTimersByTimeAsync(20);
  expect(picture()).toBeNull();
});
// Catches: live figures that wait behind the picture for the graphics chip, and an empty black canvas, or words on nothing, where they come out before that.
it('shows the live figures on flat cards until their glass is drawn', async () => {
  const waits: (() => void)[] = [];
  await phoneStood();
  vi.stubGlobal('requestAnimationFrame', (draw: () => void) => void waits.push(draw));
  const next = async () => {
    for (const draw of waits.splice(0)) draw();
    await vi.advanceTimersByTimeAsync(1);
  };
  let done = false;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    fenceSync: () => ({}),
    flush: () => {},
    isContextLost: () => false,
    SIGNALED: 1,
    getSyncParameter: () => (done ? 1 : 0),
  } as never);
  const flat = () =>
    [...document.querySelectorAll('head > style')].some((one) => /\.pool\{visibility:hidden\}[^]*\.pane/.test(one.textContent!));
  await phoneOf([
    [of(40), 0.1, 0.3],
    [of(100), 0.4],
    [of(100), 0.6],
  ]);
  for (let n = 0; n < 5; n += 1) await next();
  expect([picture(), flat()]).toEqual([null, true]);
  done = true;
  await next();
  expect(flat()).toBe(false);
});

// Catches: a curve or a figure that goes and comes back, because the picture left while the real Home was still reading it. And one that stays to its end over a
// Home where everything is there.
it.each<[string, string, boolean]>([
  ['a line that says so', '<p>Reading your trades…</p>', true],
  ['dots in place of a figure', '<b>…</b>', true],
  ['an amount that was cut', '<b>0.01234567…</b>', false],
  ['a line that nobody sees yet', '<p data-at="0,1.2,1,0.1">Reading…</p>', false],
])('waits while the real one has %s: %s', async (_, inside, stays) => {
  sizeAhead('home');
  const at: Shown['foot'] = [0, 0.1, 0.5, 0.3];
  localStorage.setItem(
    nameOf(ANN).replace('last-', 'home-'),
    JSON.stringify({
      at: Date.now(),
      sign: `home ${size()}`,
      boxes: [{ is: '.home > .hero', at, words: 40, inks: 0 }],
      foot: [0.8, 0, 0.1, 0.06],
      in: ['store', '/last-picture/home'],
    }),
  );
  await open('home')(ANN);
  home(`<section class="hero" data-at="${at.join()}">${'7'.repeat(40)}${inside}</section>`);
  await vi.advanceTimersByTimeAsync(200);
  expect(!!picture()).toBe(stays);
  await vi.advanceTimersByTimeAsync(2_000);
  expect(picture()).toBeNull();
});

// Catches: a review or a menu under an old picture.
it('goes under whatever opens', async () => {
  kept(ANN);
  await open()(ANN);
  // Closed menus always lie in the desk.
  await stand(box('account1', 0) + box('book1', 0) + '<div popover role="dialog"></div><dialog></dialog>');
  await vi.advanceTimersByTimeAsync(60);
  expect(picture()).not.toBeNull();
  document.querySelector('dialog')!.setAttribute('open', '');
  await vi.advanceTimersByTimeAsync(60);
  expect(picture()).toBeNull();
});

// Catches: an empty desk drawn over somebody's own one, because their picture was ready first.
it('lies over the empty frame, whichever of them comes first', async () => {
  kept(ANN);
  await open()(ANN);
  window.__ifcFrame!.begin();
  const room = document.getElementById(FRAME)!.shadowRoot!.querySelector<HTMLElement>('.summit')!;
  expect([picture()!.style.zIndex, room.style.zIndex]).toEqual(['1', '']);
});
