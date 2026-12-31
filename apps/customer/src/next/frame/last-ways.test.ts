// @vitest-environment happy-dom
/**
 * Every way in which somebody's last picture leaves, on the desk, on Home and on the phone, each before it is there, while it stands alone, over the real page
 * that isn't whole yet, and when half of it is gone; each with and without a finger on it. The rules are three: nobody sees it any more, nothing brings it
 * back, and what was meant for it never reaches the page behind it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetDeviceSessionKeys } from '../../shared/device-session-key';
import { FRAME } from '../base/first-picture';
import { sizeAhead } from '../base/size';
import { createLastPicture, nameOf, type Stands } from '../live/last-picture';
import type { Store } from '../live/store';
import first from './first';
import last, { type Shown } from './last';
import { sign, size } from './sign';

const ANN = '0f6c1c5e-0000-4000-8000-00000000000a',
  BEN = '0f6c1c5e-0000-4000-8000-00000000000b',
  CHOSEN = `intafaced.next.${ANN}.last-account`,
  VIEW = 'intafaced.customer.view.v1';
const PAGES = ['desk', 'home', 'phone'] as const;
type Page = (typeof PAGES)[number];
const WHEN = ['not there yet', 'just shown', 'over a page that is still coming', 'half gone'] as const;
type When = (typeof WHEN)[number];
const WAYS = PAGES.flatMap((page) => WHEN.map((when): [Page, When] => [page, when])),
  THERE = WAYS.filter(([, when]) => when !== 'not there yet');
/** The one that is open. */
let page: Page = 'desk';

const here = <T>(first: T): Store<T> & { set(next: T): void } => {
  let now = first;
  const all = new Set<() => void>();
  return { read: () => now, watch: (f) => (all.add(f), () => void all.delete(f)), set: (next) => ((now = next), all.forEach((f) => f())) };
};
/** The clock stands still here and goes on only by this. */
const passes = async (ms: number): Promise<void> => void (await vi.advanceTimersByTimeAsync(ms));
const host = () => document.getElementById(FRAME);
/** The frame of Home has the sign of the house beside it. */
const image = () => host()?.shadowRoot?.querySelector<HTMLImageElement>('img[src^="blob:"]') ?? null;
const seen = () => !!image() && image()!.style.opacity !== '0';
/** The finger is still on the picture, though nobody sees that any more. */
const catches = () => !!image() && image()!.style.pointerEvents === 'auto' && image()!.style.clipPath === 'none';
const send = (what: string, on: EventTarget = window, more: PointerEventInit = {}) =>
  on.dispatchEvent(
    new (what.startsWith('pointer') ? PointerEvent : Event)(what, {
      bubbles: true,
      composed: true,
      pointerId: 1,
      ...more,
    } as PointerEventInit),
  );
const key = (type: 'keydown' | 'keyup', code: string, more: KeyboardEventInit = {}) =>
  document.body.dispatchEvent(new KeyboardEvent(type, { code, key: code.replace('Key', ''), bubbles: true, cancelable: true, ...more }));

/** What the real desk hears. */
let hears: string[] = [];
const listen = (e: Event) => void hears.push(`${e.type} ${(e as KeyboardEvent).code}`);
const PLACES: Shown['foot'][] = [
    [0, 0.1, 0.2, 0.3],
    [0.5, 0.1, 0.2, 0.3],
  ],
  LONG: Shown['foot'] = [0, 0.1, 1, 0.7];
/** The real page, with so many letters in its two parts. The phone has one, and what is seen beside it is the dock. */
const parts = (one: number, two: number, came = true): string => {
  const words = [one, two].map((n) => '7'.repeat(n));
  if (page === 'desk')
    return `<div class="summit">${['account1', 'orders1']
      .map(
        (name, i) =>
          `<div class="box" data-box="${name}" data-at="${PLACES[i]!.join()}"><div class="boxHost"><section>${words[i]}</section></div></div>`,
      )
      .join('')}${came ? '' : '<div class="box"><div class="boxHost"><p class="pending"></p></div></div>'}</div>`;
  const glass = `<canvas class="pool"${came ? ' width="9"' : ''}></canvas>`;
  return page === 'home'
    ? `${glass}<div class="glass"><main class="home">${['hero', 'own'].map((name, i) => `<section class="${name}" data-at="${PLACES[i]!.join()}">${words[i]}</section>`).join('')}</main></div>`
    : `<div class="ph">${glass}<div class="home" data-at="0,0,1,2.4">${words[0]}</div><nav class="dock">${words[1]}</nav></div>`;
};
/** A coin, a press on Close in the row of another one, and the search. All of it lies where nothing else does. */
const PRESSES: Shown['presses'] = [
  [0.3, 0.2, 0.1, 0.1, 'coin SOL Prices'],
  [0.3, 0.5, 0.2, 0.1, 'line one Your trades'],
  [0.4, 0.5, 0.1, 0.1],
  [0.3, 0.8, 0.1, 0.05, 'search '],
];
const CONTROLS = `<section aria-label="News"><button data-goes="coin SOL">SOL</button></section>
  <section aria-label="Prices"><button data-goes="coin SOL">SOL</button></section>
  <section aria-label="Your trades"><button data-goes="line one">BTC</button><button>Close</button></section>
  <label data-goes="search"><input></label>`;
const FREE = { desk: '[data-box=orders1]', home: '.own', phone: '.dock' };
const stand = async (inside: string) => {
  document.getElementById('root')!.innerHTML = inside;
  for (const what of ['keydown', 'keyup']) window.addEventListener(what, listen, true);
  await passes(5);
};
const coming = () => stand(parts(0, 0, false)),
  half = () => stand(parts(0, 100)),
  whole = () => stand(parts(40, 100));

let app: ReturnType<typeof visit>;
const visit = () => {
  const who = {
    userId: here<string | null>(ANN),
    account: here<string | null>('one'),
    visits: here(false),
    hidden: here(false),
    fresh: here(true),
    trades: here<Stands>({}),
    lies: here<Stands>({}),
  };
  const { start, follow } = createLastPicture(who),
    stops = [start(), follow()];
  return { ...who, stop: () => stops.forEach((stop) => stop()) };
};
let says: (who: string | null) => Promise<void>;
/** Opens the page and goes on until that moment. */
async function open(on: Page, when: When, before = () => {}): Promise<void> {
  page = on;
  keeps(ANN, 'one', 'hers');
  document.body.innerHTML = '<div id="root"></div>';
  const asked: { tell?: (userId: string | null) => void } = {};
  first({ page, sheets: [], asked, last: '/last.js', version: 'one' });
  before();
  last(window.__ifcFrame!);
  app = visit();
  says = async (who) => (asked.tell!(who), await passes(5));
  await passes(5);
  if (when === 'not there yet') return expect(seen()).toBe(false);
  await says(ANN);
  if (when === 'over a page that is still coming') await coming();
  if (when === 'half gone') await half();
  // A finger that lay there before it wants the real desk.
  expect(seen()).toBe(when === 'just shown' || !window.__ifcFrame!.touched);
}
const HERS = () => nameOf(ANN, page === 'desk' ? 'last' : 'home');
const note = (who: string, account: string, file: string): string => {
  const words = [40, 100],
    all = { desk: ['account1', 'orders1'].map((name) => `[data-box=${name}]`), home: ['.home > .hero', '.home > .own'], phone: [] }[page],
    is: Shown & { account: string } = {
      account,
      at: Date.now() - 60_000,
      sign: page === 'desk' ? sign(who) : `${page} ${size()}`,
      ...(page === 'desk' ? { market: 'BTC-PERP' } : {}),
      boxes: all.length
        ? all.map((one, i) => ({ is: one, at: PLACES[i]!, words: words[i]! }))
        : [{ is: '.home', at: LONG, words: 40, long: true }],
      foot: [0, 0.97, 1, 0.03],
      presses: PRESSES,
      in: ['store', `/last-picture/${file}`],
    };
  return JSON.stringify(is);
};
/** What lies in the browser when the page opens. */
const keeps = (who: string, account: string, file: string) => {
  sizeAhead(page === 'desk' ? 'desk' : 'home');
  localStorage.setItem(`intafaced.next.${who}.last-seen`, '{}');
  localStorage.setItem(CHOSEN, account);
  localStorage.setItem(HERS(), note(who, account, file));
};
/** The rest of the visit. Nothing of the picture may come back in it. */
async function goesOn(when: When): Promise<void> {
  if (when === 'not there yet') await says(ANN);
  expect(seen()).toBe(false);
  if (when !== 'half gone') await half();
  for (let ms = 0; ms < 3_000; ms += 40) {
    await passes(40);
    expect(seen()).toBe(false);
  }
  expect(host()).toBeNull();
}
/** A change that another tab made: this one hears of it, but nothing in it did that. */
const elsewhere = (change: () => void) => () => {
  change();
  window.dispatchEvent(new StorageEvent('storage'));
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('requestAnimationFrame', (draw: () => void) => setTimeout(draw, 1));
  for (const side of ['clientWidth', 'clientHeight'])
    Object.defineProperty(HTMLElement.prototype, side, { configurable: true, get: () => 900 });
  HTMLImageElement.prototype.decode = () => Promise.resolve();
  vi.stubGlobal('caches', {
    match: () => Promise.resolve({ blob: () => Promise.resolve('hers') }),
    open: () => Promise.resolve({ keys: () => Promise.resolve([]) }),
    delete: () => Promise.resolve(true),
  });
  vi.spyOn(URL, 'createObjectURL').mockImplementation((file) => `blob:${String(file)}`);
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const [x = 0, y = 0, w = 0, h = 0] = (this.getAttribute('data-at') ?? '').split(',').map(Number);
    return new DOMRect(x * innerWidth, y * innerHeight, w * innerWidth, h * innerHeight);
  });
  sessionStorage.clear();
  localStorage.clear();
  hears = [];
});
afterEach(() => {
  app.stop();
  host()?.remove();
  for (const what of ['keydown', 'keyup']) window.removeEventListener(what, listen, true);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const REASONS: [string, () => void][] = [
  ['a sign-out here', () => forgetDeviceSessionKeys()],
  ['a sign-out in another tab', elsewhere(() => (localStorage.removeItem(HERS()), localStorage.removeItem(CHOSEN)))],
  ['a sign-out in another tab, heard by the app first', () => (localStorage.removeItem(HERS()), app.userId.set(null))],
  ['somebody else here', () => (app.userId.set(BEN), app.account.set('his'))],
  ['somebody else in another tab', elsewhere(() => (localStorage.removeItem(HERS()), localStorage.setItem(nameOf(BEN, 'last'), '{}')))],
  ['another account here', () => app.account.set('two')],
  [
    'another account in another tab, which has a picture of that already',
    elsewhere(() => localStorage.setItem(HERS(), localStorage.getItem(HERS())!.replace('"one"', '"two"').replace('hers', 'new'))),
  ],
  ['hidden amounts here', () => app.hidden.set(true)],
  ['hidden amounts in another tab', elsewhere(() => localStorage.setItem(VIEW, '{"hideBalances":true}'))],
  // The other tab was told first, and took the note away before this one asks.
  ['hidden amounts here, after another tab', () => (localStorage.removeItem(HERS()), app.hidden.set(true))],
];

// Catches: old amounts over a desk that somebody signed out of, hid or changed the account of, in this tab or in another one.
describe.each(WAYS)('on the %s a picture that is %s', (page, when) => {
  it.each(REASONS)('is gone at once with %s', async (_, happens) => {
    await open(page, when);
    happens();
    await goesOn(when);
  });

  // Catches: the same while a finger lies on it. It would press what the real desk has there.
  if (when !== 'not there yet')
    it.each(REASONS)('stays under the finger with %s', async (_, happens) => {
      await open(page, when);
      send('pointerdown', host()!);
      happens();
      expect([seen(), catches()]).toEqual([false, true]);
      await whole();
      await passes(300);
      expect([seen(), catches()]).toEqual([false, true]);
      send('pointerup', host()!);
      await passes(400);
      expect(catches()).toBe(true);
      await passes(200);
      expect(host()).toBeNull();
    });
});

// Catches: a press that began on the picture, or before there was any, and ends on a button of the real desk.
it.each(WAYS)('keeps a press to itself: %s, %s', async (page, when) => {
  await open(page, when);
  send('pointerdown', when === 'not there yet' ? document.body : host()!);
  if (when === 'not there yet') await says(ANN);
  // Without a desk there is nothing better to see.
  expect(seen()).toBe(when === 'not there yet' || when === 'just shown');
  for (const comes of [coming, half, whole]) {
    await comes();
    // However long it lies there.
    await passes(1_500);
    expect([seen(), catches()]).toEqual([false, true]);
  }
  send('pointerup', host()!);
  await passes(300);
  // The second half of a double press was meant for it too.
  send('pointerdown', host()!);
  await passes(400);
  expect(catches()).toBe(true);
  send('pointercancel', host()!);
  await passes(60);
  expect(host()).toBeNull();
});
// Catches: a press that began while the picture's own file was still on its way.
it.each(PAGES)('knows of a finger that was down before anything of the picture was there: %s', async (page) => {
  await open(page, 'half gone', () => send('pointerdown', document.body, { pointerId: 3 }));
  expect([seen(), catches()]).toEqual([false, true]);
  await passes(3_000);
  expect(catches()).toBe(true);
  send('pointerup', host()!, { pointerId: 3 });
  await passes(600);
  expect(host()).toBeNull();
  await open(page, 'half gone', () => (send('pointerdown', document.body), send('pointerup', document.body)));
  expect(seen()).toBe(true);
});
// Catches: an unseen picture that lies over the desk for ever, because the browser's own menu took the end of the press.
it.each(PAGES)('goes when the mouse comes back without a button down: %s', async (page) => {
  await open(page, 'half gone');
  send('pointerdown', host()!);
  await passes(3_000);
  expect(catches()).toBe(true);
  send('pointermove', window, { buttons: 2 });
  await passes(60);
  expect(catches()).toBe(true);
  send('pointermove');
  await passes(60);
  expect(host()).toBeNull();
});
// Catches: a mouse that rolls, or a second finger that is lifted, taken for the end of the first one.
it.each(PAGES)('knows the finger that is down: %s', async (page) => {
  await open(page, 'half gone');
  send('pointerdown', host()!, { pointerId: 7 });
  send('pointermove');
  send('pointerup');
  await passes(700);
  expect(catches()).toBe(true);
  send('pointerup', host()!, { pointerId: 7 });
  await passes(600);
  expect(host()).toBeNull();
});
it.each(PAGES)('lets a press through where the real desk is seen already: %s', async (page) => {
  await open(page, 'half gone');
  send('pointerdown', document.querySelector(FREE[page])!);
  expect(host()).toBeNull();
});

// Catches: Shift F on an old picture that opens "Close all" on the desk behind it, and a key that is held until the picture is gone.
it.each(WAYS)('keeps a key to itself: %s, %s', async (page, when) => {
  await open(page, when);
  key('keydown', 'ShiftLeft');
  if (when === 'not there yet') await says(ANN);
  key('keydown', 'KeyF', { shiftKey: true });
  if (when === 'not there yet' || when === 'just shown') await half();
  expect(seen()).toBe(false);
  for (let n = 0; n < 50; n += 1) {
    await passes(60);
    key('keydown', 'KeyF', { shiftKey: true, repeat: true });
  }
  key('keyup', 'KeyF', { shiftKey: true });
  // Shift went down before the picture stood there, so the desk may hear of its end.
  key('keyup', 'ShiftLeft');
  expect(hears).toEqual(when === 'not there yet' ? ['keyup ShiftLeft'] : []);
  expect(host()).toBeNull();
  hears = [];
  key('keydown', 'KeyF');
  key('keyup', 'KeyF');
  expect(hears).toEqual(['keydown KeyF', 'keyup KeyF']);
});
it.each(PAGES)('hears a key again when nobody heard the end of the last one: %s', async (page) => {
  for (const ends of [() => key('keyup', 'MetaLeft', { key: 'Meta' }), () => passes(2_100)]) {
    await open(page, 'half gone');
    key('keydown', 'MetaLeft', { key: 'Meta', metaKey: true });
    key('keydown', 'KeyK', { metaKey: true });
    await ends();
    expect(hears).toEqual([]);
    key('keydown', 'KeyF');
    expect(hears).toEqual(['keydown KeyF']);
    hears = [];
    for (const what of ['keydown', 'keyup']) window.removeEventListener(what, listen, true);
    app.stop();
  }
});
// Catches: a search that somebody asked for before the desk stood (`base/desk-entry.ts`), lost to the picture.
it.each(PAGES)('leaves the keys to the search until the desk is there, and is gone in the same moment as that comes: %s', async (page) => {
  await open(page, 'just shown');
  window.addEventListener('keydown', listen, true);
  key('keydown', 'KeyK', { ctrlKey: true });
  key('keyup', 'KeyK', { ctrlKey: true });
  expect(hears).toEqual(['keydown KeyK']);
  expect(seen()).toBe(true);
  await coming();
  expect(host()).toBeNull();
  key('keydown', 'KeyE');
  expect(hears).toContain('keydown KeyE');
});
// Catches: a digit lost in the search because the key before it, from when the picture stood there, wasn't up yet. Who types fast has two down at once.
it.each(PAGES)('leaves what is typed in a field to that, also with a key still down: %s', async (page) => {
  await open(page, 'just shown');
  window.addEventListener('keydown', listen, true);
  key('keydown', 'KeyA');
  await coming();
  document.body.append(document.createElement('input'));
  document.querySelector('input')!.focus();
  key('keydown', 'KeyB');
  document.querySelector('input')!.remove();
  expect(hears).toEqual(['keydown KeyA', 'keydown KeyB']);
});

it.each(WAYS)('goes with the wheel once there is a desk to roll: %s, %s', async (page, when) => {
  await open(page, when);
  send('wheel');
  if (when === 'not there yet') await says(ANN);
  const stays = when === 'not there yet' || when === 'just shown';
  expect(seen()).toBe(stays);
  if (stays) return;
  await goesOn(when);
});
it.each(WAYS)('goes when the window changes, which has other places: %s, %s', async (page, when) => {
  await open(page, when);
  vi.stubGlobal('innerWidth', innerWidth - 300);
  send('resize');
  await goesOn(when);
});
// Catches: somebody's old amounts that go on standing there when the app hears that it is somebody else's page now, or nobody's; and a picture that comes
// back because the app says once more who this is.
it.each(THERE)('follows what the app says about who this is: %s, %s', async (page, when) => {
  for (const who of [BEN, null]) {
    await open(page, when);
    window.__ifcFrame!.tell(ANN);
    expect(seen()).toBe(true);
    window.__ifcFrame!.tell(who);
    expect(seen()).toBe(false);
    await passes(5);
    expect(seen()).toBe(false);
    app.stop();
    host()?.remove();
  }
  await open(page, when);
  app.hidden.set(true);
  expect(seen()).toBe(false);
  localStorage.setItem(HERS(), '{}');
  window.__ifcFrame!.tell(ANN);
  await goesOn(when);
});
// Catches: a picture that a browser's own "resize" of the same size, or another tab's own notes, take away long before the desk is there.
it.each(THERE)('stays when nothing of it changed: %s, %s', async (page, when) => {
  await open(page, when);
  send('resize');
  localStorage.setItem('intafaced.next.visitor.something', '1');
  window.dispatchEvent(new StorageEvent('storage'));
  await passes(200);
  expect(seen()).toBe(true);
});

it.each(PAGES)('goes when its time is over and when the desk is as full, also under a finger: %s', async (page) => {
  await open(page, 'half gone');
  await passes(1_800);
  expect(seen()).toBe(true);
  await passes(300);
  expect(host()).toBeNull();
  await open(page, 'just shown');
  await whole();
  await passes(60);
  expect(host()).toBeNull();
  // Something else opens there, as the door does.
  await open(page, 'just shown');
  send('pointerdown', host()!);
  document.getElementById('root')!.innerHTML = '<p>Sign in</p>';
  await passes(5);
  expect([seen(), catches()]).toEqual([false, true]);
  send('pointerup', host()!);
  await passes(600);
  expect(host()).toBeNull();
});

describe.each(PAGES)('a press on it, on the %s', (page) => {
  let did: string[] = [];
  const at = (x: number, y: number) => ({ clientX: x * innerWidth, clientY: y * innerHeight });
  const lit = () => !!host()?.shadowRoot?.querySelector('div > i[style*="box-shadow"]');
  const press = (x: number, y: number) => {
    send('pointerdown', host()!, at(x, y));
    send('pointerup', host()!, at(x, y));
  };
  /** The real page, and what is pressed on it. */
  const comes = async (controls = CONTROLS, of = parts(0, 100)) => {
    await stand(of);
    const more = document.createElement('div');
    more.innerHTML = controls;
    for (const one of more.querySelectorAll<HTMLElement>('button, input')) {
      const name = `${one.closest('section')?.getAttribute('aria-label') ?? 'search'} ${one.textContent}`.trim();
      one.onclick = () => void did.push(name);
      one.onfocus = () => void did.push(`${name} focused`);
    }
    document.querySelector('.summit, .home')!.append(more);
    await passes(100);
  };
  beforeEach(() => {
    did = [];
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(90);
  });

  // Catches: the first press after coming back that does nothing, and one that opens the same coin from another part of the page.
  it('opens what it opens as soon as the real one is there, once, and looks pressed until then', async () => {
    await open(page, 'just shown');
    press(0.35, 0.25);
    expect([lit(), seen(), did]).toEqual([true, true, []]);
    await passes(3_000);
    expect(lit()).toBe(true);
    await comes();
    expect([did, seen(), lit()]).toEqual([['Prices SOL'], false, false]);
    await passes(3_000);
    expect(did).toHaveLength(1);
    expect(host()).toBeNull();
  });
  it('opens it over a page that is still coming, once the control is there', async () => {
    await open(page, 'over a page that is still coming');
    press(0.35, 0.25);
    await passes(300);
    expect([lit(), did]).toEqual([true, []]);
    await comes();
    expect(did).toEqual(['Prices SOL']);
  });
  // Catches: a press that waits for the next look at the page, up to 50 ms, though what it opens stands there already (#19963).
  it('opens it in the very change that brings the control, before any clock goes on', async () => {
    await open(page, 'over a page that is still coming');
    press(0.35, 0.25);
    await passes(300);
    const more = document.createElement('section');
    more.setAttribute('aria-label', 'Prices');
    more.innerHTML = '<button data-goes="coin SOL">SOL</button>';
    more.querySelector('button')!.onclick = () => void did.push('Prices SOL');
    const heard = new Promise<void>((go) =>
      new MutationObserver(() => go()).observe(document.getElementById('root')!, { childList: true, subtree: true }),
    );
    vi.stubGlobal('setTimeout', () => 0);
    document.querySelector('.summit, .home')!.append(more);
    await heard;
    expect(did).toEqual(['Prices SOL']);
  });
  it('puts whoever pressed the search into it', async () => {
    await open(page, 'just shown');
    press(0.35, 0.82);
    await comes();
    expect(did).toEqual(['search focused']);
  });
  // Catches: a trade that somebody closes by a press on an old picture, or a trade's page in place of that.
  it('never sends or changes anything, however it is meant', async () => {
    await open(page, 'just shown');
    press(0.45, 0.55);
    expect(lit()).toBe(false);
    await comes();
    await passes(3_000);
    expect(did).toEqual([]);
    // The same row beside its button only opens it.
    host()?.remove();
    app.stop();
    await open(page, 'just shown');
    press(0.32, 0.55);
    await comes();
    expect(did).toEqual(['Your trades BTC']);
  });
  it('does nothing when that isn’t there any more, and leaves nothing behind', async () => {
    await open(page, 'just shown');
    press(0.35, 0.25);
    await comes('<section aria-label="News"><button data-goes="coin SOL">SOL</button></section>');
    await passes(3_000);
    expect([did, lit(), host()]).toEqual([[], false, null]);
  });
  // Catches: a page that opens by itself after somebody went on to something else, or in front of somebody else.
  it.each<[string, () => void]>([
    ['they pressed something that does more', () => press(0.45, 0.55)],
    ['they pressed a key', () => key('keydown', 'Escape')],
    ['somebody else is here', () => (app.userId.set(BEN), app.account.set('his'))],
    ['they signed out', () => forgetDeviceSessionKeys()],
    ['their account is another one', () => app.account.set('two')],
    ['they hid their amounts', () => app.hidden.set(true)],
  ])('is forgotten when %s', async (_, happens) => {
    await open(page, 'just shown');
    press(0.35, 0.25);
    happens();
    expect(lit()).toBe(false);
    await comes();
    await passes(3_000);
    expect(did).toEqual([]);
  });
  it('is none when the finger went on or never came up', async () => {
    for (const ends of [() => send('pointermove', host()!, { ...at(0.35, 0.4), buttons: 1 }), () => send('pointercancel', host()!)]) {
      await open(page, 'just shown');
      send('pointerdown', host()!, at(0.35, 0.25));
      ends();
      send('pointerup', host()!, at(0.35, 0.4));
      await comes();
      await passes(700);
      expect(did).toEqual([]);
      host()?.remove();
      app.stop();
    }
    // Afterwards the mouse may go where it likes.
    await open(page, 'just shown');
    press(0.35, 0.25);
    send('pointermove', host()!, at(0.9, 0.9));
    await comes();
    expect(did).toEqual(['Prices SOL']);
  });
  // Catches: a press lost because the account turned out to be another than on the picture, which is no reason not to open a coin.
  it('still opens it when the picture goes because something was traded', async () => {
    await open(page, 'just shown');
    app.trades.set({ positions: 1 });
    press(0.35, 0.25);
    app.trades.set({ positions: 2 });
    expect(seen()).toBe(false);
    await comes();
    expect(did).toEqual(['Prices SOL']);
    await passes(3_000);
    expect(host()).toBeNull();
  });
  it('waits for what lies over the page', async () => {
    await open(page, 'just shown');
    press(0.35, 0.25);
    await comes(`${CONTROLS}<dialog open>What changed</dialog>`);
    expect(did).toEqual([]);
    document.querySelector('dialog')!.remove();
    await passes(100);
    expect(did).toEqual(['Prices SOL']);
  });
});
