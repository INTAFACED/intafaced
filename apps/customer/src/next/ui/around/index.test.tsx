// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { around, SEEN } from '../../base/around.ts';
import { PAGES } from './pages.ts';
import Around from './index.tsx';
import { says } from './says.ts';

const REEL = PAGES[0]!.film;
const partial = <T,>(one: Partial<T>): T => one as T;
/** Stands for the bytes of the film at this address: here the address itself. */
const BYTES = new Map(PAGES.flatMap((page) => page.film.files.map((file) => [file.src, file.sha256])));
let root: Root | null = null,
  /** What the server does with a film. `swaps`: other bytes lie there. */ line: 'gives' | 'refuses' | 'hangs' | 'swaps' = 'gives',
  calm = false;
const played: string[] = [];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  line = 'gives';
  calm = false;
  played.length = 0;
  vi.stubGlobal('matchMedia', () => ({ matches: calm }));
  vi.stubGlobal(
    'fetch',
    vi.fn((src: string) =>
      line === 'hangs'
        ? new Promise(() => undefined)
        : Promise.resolve(line === 'refuses' ? new Response(null, { status: 404 }) : new Response(line === 'swaps' ? 'another film' : src)),
    ),
  );
  // `film.test.ts` holds the real sum. Here the bytes above have the one their name promises, and all others another.
  vi.spyOn(crypto.subtle, 'digest').mockImplementation((_, bytes) => {
    const sum = BYTES.get(new TextDecoder().decode(bytes as ArrayBuffer)) ?? '00';
    return Promise.resolve(Uint8Array.from(sum.match(/../g)!, (pair) => Number.parseInt(pair, 16)).buffer);
  });
  URL.createObjectURL = () => 'blob:film';
  URL.revokeObjectURL = () => undefined;
  HTMLImageElement.prototype.decode = () => Promise.resolve();
  const media = HTMLMediaElement.prototype;
  media.canPlayType = () => 'probably';
  media.play = function () {
    played.push(this.getAttribute('aria-label') ?? '');
    return Promise.resolve();
  };
  media.pause = () => undefined;
  // The page behind it: a desk that stands. What moves is over at once.
  Element.prototype.animate = () => {
    const one = partial<Animation>({
      pause: () => undefined,
      cancel: () => undefined,
      play: () => undefined,
      finish: () => undefined,
      finished: Promise.resolve(partial<Animation>({})),
    });
    queueMicrotask(() => one.onfinish?.(partial<AnimationPlaybackEvent>({})));
    return one;
  };
  Element.prototype.getClientRects = () => partial<DOMRectList>({ length: 1 });
  document.body.innerHTML = '<div class="summit"><div class="topbar"><button class="search"></button></div><div class="box"></div></div>';
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  around.over();
  document.body.replaceChildren();
  localStorage.clear();
  sessionStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** The clock of the test goes on by so much. Nothing here waits. */
const passes = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
async function opens(page = 0) {
  const at = document.body.appendChild(document.createElement('div'));
  around.show();
  root = createRoot(at);
  await act(async () => root!.render(<Around />));
  await passes(100);
  for (let i = 0; i < page; i++) await press(i ? 'Continue' : 'Watch the tour');
}
const live = (what: string) => [...document.querySelectorAll<HTMLElement>(`.ar ${what}`)].filter((one) => !one.closest('[inert]'));
async function press(name: string) {
  const button = live('button').find((one) => one.textContent === name || one.querySelector('b')?.textContent === name);
  expect(button, `a button “${name}”`).toBeDefined();
  await act(async () => button!.click());
  await passes(100);
}
async function key(name: string) {
  await act(async () => void document.body.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })));
  await passes(100);
}
/** The desk's search line, as its own button opens it. */
function lineComes() {
  const search = document.querySelector<HTMLElement>('.summit .search')!,
    asked = vi.fn();
  search.dataset['goes'] = 'search';
  search.addEventListener('click', () => {
    asked();
    const line = document.createElement('dialog');
    line.innerHTML = '<input role="combobox">';
    document.querySelector('.summit')!.append(line);
    line.setAttribute('open', '');
    line.querySelector('input')!.focus();
  });
  return asked;
}
const inLine = () => document.querySelector<HTMLInputElement>('dialog[open] input[role="combobox"]')?.value;
/** One key as a browser gives it: to whatever has the keyboard, and into that field where nobody took it. */
function hits(name: string, more: KeyboardEventInit = {}) {
  const at = document.activeElement ?? document.body,
    e = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...more });
  at.dispatchEvent(e);
  const to = document.activeElement;
  if (!e.defaultPrevented && !more.ctrlKey && to instanceof HTMLInputElement) {
    if (name.length === 1) to.setRangeText(name, to.selectionStart!, to.selectionEnd!, 'end');
    else if (name === 'Backspace') to.setRangeText('', to.selectionStart! - 1, to.selectionEnd!, 'end');
    else return e;
    to.dispatchEvent(new Event('input', { bubbles: true }));
  }
  return e;
}
const asksForLine = () => act(async () => hits('k', { ctrlKey: true }));
/** Without waiting between the letters, or so many milliseconds after each. */
async function writes(words: string, every = 0) {
  if (!every) return act(async () => [...words].forEach((one) => hits(one)));
  for (const one of words) {
    await act(async () => void hits(one));
    await passes(every);
  }
}
const TRIED = PAGES.findIndex((one) => one.tries) + 1;
const headline = () => live('h1').map((one) => one.textContent);
const film = () => live('.ar-film video')[0] as HTMLVideoElement;
/** Which picture stands there: the film itself, its first one or its finished one. */
const seen = () => {
  const all = live('.ar-film > .shown');
  return all.at(-1)!.tagName === 'VIDEO' ? 'film' : all.at(-1)!.getAttribute('src') === REEL.last ? 'finished' : 'first';
};
/** The step that is marked as the one now. */
const marked = () =>
  live('.ar-steps > button')
    .find((one) => one.ariaCurrent === 'step')
    ?.querySelector('b')?.textContent;
const everywhere = [0, ...PAGES.map((_, i) => i + 1)];

// Catches: somebody trapped in the window, on whatever page of it, with or without a film.
for (const how of ['gives', 'hangs'] as const)
  it.each(everywhere.flatMap((page) => ['Skip', 'Escape'].map((out) => [out, page] as const)))(
    `%s on page %i leads to their desk while the line ${how} films, and it doesn't come back`,
    async (out, page) => {
      line = how;
      await opens(page);
      if (out === 'Skip') await press(out);
      else await key(out);
      await passes(50);
      expect(around.read()).toBeNull();
      expect(document.activeElement?.className).toBe('search');
      expect(localStorage.getItem(SEEN)).toBe('seen');
      expect(sessionStorage.length).toBe(0);
    },
  );

// Catches: somebody without an account who asks whose money that is.
it('says on every page with a film that the account is an example, and never on the welcome', async () => {
  const says = () => [...document.querySelectorAll('.ar .on')].some((one) => one.textContent === 'Example account');
  await opens();
  expect(says()).toBe(false);
  await press('Watch the tour');
  for (const page of PAGES) {
    expect(says(), page.id).toBe(true);
    if (page !== PAGES.at(-1)) await press('Continue');
  }
});

it('leads through every page and back again, and ends at the desk', async () => {
  await opens();
  expect(headline()).toEqual(['Welcome to INTAFACED']);
  await press('Watch the tour');
  for (const [i, page] of PAGES.entries()) {
    expect(headline()).toEqual([page.headline]);
    if (page.film.files.length) expect(played.at(-1)).toBe(page.shows);
    await press(i === PAGES.length - 1 ? 'Back' : 'Continue');
  }
  for (const page of PAGES.slice(0, -1).reverse()) {
    expect(headline()).toEqual([page.headline]);
    await press('Back');
  }
  expect(headline()).toEqual(['Welcome to INTAFACED']);
  for (let i = 0; i <= PAGES.length; i++) await key('Enter');
  await passes(50);
  expect(around.read()).toBeNull();
});

// Catches: the page going blank when a film fails after its page was left for one with more steps.
it('leaves the words of the next page alone when a film left behind fails', async () => {
  const page = PAGES.findIndex((one, i) => one.steps.length && one.steps.length < (PAGES[i + 1]?.steps.length ?? 0));
  const fails: (() => void)[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise((_, reject) => fails.push(() => reject(new Error('gone'))))),
  );
  await opens(page + 1);
  await press('Continue');
  const words = live('.ar-steps')[0]!.innerHTML;
  await act(async () => fails.forEach((fail) => fail()));
  expect(headline()).toEqual([PAGES[page + 1]!.headline]);
  expect(live('.ar-steps')[0]!.children.length).toBe(PAGES[page + 1]!.steps.length);
  expect(words).not.toBe('');
});

it('plays the step that is pressed, and the arrows go from step to step and then to the next page', async () => {
  await opens(1);
  const [first, second] = PAGES[0]!.steps;
  expect(seen()).toBe('film');
  await press(second!.title);
  expect(film().currentTime).toBe(second!.from);
  await key('ArrowLeft');
  expect(film().currentTime).toBe(first!.from);
  for (const step of PAGES[0]!.steps.slice(1)) {
    await key('ArrowRight');
    expect(film().currentTime).toBe(step.from);
  }
  await key('ArrowLeft');
  await key('ArrowLeft');
  await key('ArrowLeft');
  expect(film().currentTime).toBe(first!.from);
  await key('ArrowLeft');
  expect(headline()).toEqual(['Welcome to INTAFACED']);
});

// Catches: the page they leave showing its first picture again before the next one has covered it, or the words running ahead of the picture, on however slow a
// computer. Nothing here goes by a clock: each part waits for the one before it.
it.each([
  ['Continue', 2, 3],
  ['Back', 3, 2],
])(
  'changes picture, words, dots and button in one moment, and leaves the page before it alone until it is covered: %s',
  async (how, from, to) => {
    await opens(from);
    const left = film(),
      layer = left.parentElement!,
      pause = vi.fn(),
      says = () => [...document.querySelectorAll('.ar-words.on h1')].map((one) => one.textContent),
      dot = () => [...document.querySelectorAll('.ar-dots u')].findIndex((one) => one.className === 'on');
    left.pause = pause;
    left.currentTime = 4;
    const draws: (() => void)[] = [];
    let covers = (): void => undefined;
    HTMLImageElement.prototype.decode = () => new Promise((ok) => draws.push(ok));
    Element.prototype.animate = () =>
      partial<Animation>({ cancel: () => undefined, finished: new Promise((ok) => (covers = () => ok(partial<Animation>({})))) });
    await press(how);
    // The next picture can't be drawn yet: all of the page stands, and its film stands still.
    expect(pause).toHaveBeenCalled();
    expect([layer.className, says(), dot()]).toEqual(['ar-film on', [PAGES[from - 1]!.headline], from]);
    await act(async () => draws.forEach((one) => one()));
    await passes(100);
    // It comes. The one before it lies whole under it, on the same picture.
    expect([layer.className, says(), dot()]).toEqual(['ar-film under', [PAGES[to - 1]!.headline], to]);
    await passes(5_000);
    expect([layer.className, left.className, left.currentTime]).toEqual(['ar-film under', 'shown', 4]);
    await act(async () => covers());
    await passes(100);
    expect([layer.className, left.className]).toEqual(['ar-film', '']);
  },
);

// Catches: the last picture they left at, seen for a moment when they come back to a page.
it('shows a film they come back to only once its first picture is drawn again', async () => {
  await opens(1);
  film().currentTime = 4;
  await press('Continue');
  const asked: VideoFrameRequestCallback[] = [];
  HTMLVideoElement.prototype.requestVideoFrameCallback = (one) => asked.push(one);
  try {
    await press('Back');
    const draws = (mediaTime: number) =>
      act(async () => asked.splice(0).forEach((one) => one(0, partial<VideoFrameCallbackMetadata>({ mediaTime }))));
    expect(film().currentTime).toBe(0);
    expect(seen()).toBe('first');
    await draws(4);
    expect(seen()).toBe('first');
    await draws(0);
    expect(seen()).toBe('film');
  } finally {
    Reflect.deleteProperty(HTMLVideoElement.prototype, 'requestVideoFrameCallback');
  }
});

// Catches: a second press on “Continue” that is taken for one on “Open my desk”, and the last page never seen.
it('takes no press for “Open my desk” before those words stand there', async () => {
  await opens(PAGES.length - 1);
  HTMLImageElement.prototype.decode = () => new Promise(() => undefined);
  await press('Continue');
  await press('Continue');
  await passes(300);
  expect(around.read()).toBe('open');
});

// Catches: what was said of the example standing under their own desk.
it('takes the words for the example away before their own desk comes', async () => {
  await opens(PAGES.length);
  const all = document.querySelector<HTMLElement>('.ar')!,
    moves = vi.spyOn(Element.prototype, 'animate');
  moves.mockClear();
  await act(async () => live('.ar-button')[0]!.click());
  expect(all.dataset['ends']).toBe('');
  expect(moves).not.toHaveBeenCalled();
  await passes(200);
  expect(moves).toHaveBeenCalled();
  expect(around.read()).toBeNull();
});

// Catches: a button lying on the finished picture, over what it shows; or no way to see the film again.
it('rests on its finished picture with nothing on it, and each step plays again', async () => {
  await opens(1);
  await act(async () => void film().dispatchEvent(new Event('ended')));
  expect(live('.ar-again:not([hidden])')).toEqual([]);
  expect(live('.ar-film button')).toEqual([]);
  expect(seen()).toBe('film');
  const before = played.length;
  await press(PAGES[0]!.steps[0]!.title);
  expect(played.length).toBe(before + 1);
  expect(film().currentTime).toBe(PAGES[0]!.steps[0]!.from);
});
it('offers to play where a film waits, beside the window and never on its picture', async () => {
  calm = true;
  await opens(1);
  expect(live('.ar-again:not([hidden])').map((one) => one.textContent)).toEqual(['Play']);
  expect(live('.ar-films .ar-again')).toEqual([]);
  await press('Play');
  expect(live('.ar-again:not([hidden])')).toEqual([]);
  expect(seen()).toBe('film');
});

// Catches: the words and the desk running ahead of the pane they lie on, where the computer is busy as the window opens.
it('opens by one clock: everything on the pane is at the same moment as the pane', async () => {
  const all: Animation[] = [];
  const draws: FrameRequestCallback[] = [];
  Element.prototype.animate = () => {
    const one = partial<Animation>({
      pause: vi.fn(),
      cancel: vi.fn(),
      finish: vi.fn(),
      currentTime: null,
      finished: new Promise(() => undefined),
    });
    all.push(one);
    return one;
  };
  await opens();
  all.length = 0;
  vi.stubGlobal('requestAnimationFrame', (next: FrameRequestCallback) => draws.push(next));
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  await press('Watch the tour');
  const start = performance.now(),
    moves = all.filter((one) => vi.mocked(one.pause).mock.calls.length);
  expect(moves.length).toBeGreaterThan(5);
  // The page is held up for a whole second: the way goes on where it was.
  for (const late of [1_000, 1_016]) draws.splice(0).forEach((draw) => draw(start + late));
  const times = new Set(moves.map((one) => Math.round(Number(one.currentTime))));
  expect(times).toEqual(new Set([66]));
});

// Catches: an empty window, or steps nobody can read, where a film is refused, never comes or can't be played.
it.each(['refuses', 'swaps', 'hangs', 'breaks', 'never begins', 'reduced motion'] as const)(
  'shows the finished picture and every word where the film %s',
  async (how) => {
    if (how === 'reduced motion') calm = true;
    else if (how === 'never begins') HTMLMediaElement.prototype.play = () => new Promise(() => undefined);
    else if (how !== 'breaks') line = how;
    await opens(1);
    if (how === 'hangs') {
      expect(seen()).toBe('first');
      // All of it can be read before anybody gets impatient.
      await passes(3_600);
      for (const step of live('.ar-steps span')) expect(step.style.opacity).toBe('1');
      await passes(20_000);
    }
    if (how === 'never begins') for (const _ of REEL.files) await passes(9_100);
    // Both of its files, one after the other.
    if (how === 'breaks')
      for (const _ of REEL.files) {
        await act(async () => void film().dispatchEvent(new Event('error')));
        await passes(100);
      }
    expect(seen()).toBe('finished');
    for (const step of live('.ar-steps span')) expect(step.style.opacity).toBe('1');
    expect(live('.ar-steps b').map((one) => one.textContent)).toEqual(PAGES[0]!.steps.map((one) => one.title));
    if (how === 'reduced motion') expect(fetch).not.toHaveBeenCalled();
  },
);

// Catches: six seconds of nothing after they pressed, where the desk still waits for its prices.
it.each(['Skip', 'Escape', 'Skip on a page', 'Open my desk'])(
  'says that the desk is on its way after “%s”, and opens it as it is after two seconds',
  async (how) => {
    await opens(how === 'Skip on a page' ? 2 : how === 'Open my desk' ? PAGES.length : 0);
    document.querySelector('.summit .box')!.innerHTML = '<div class="boxHost"><div class="pending"></div></div>';
    const said = () => live('.ar-opens').length;
    if (how === 'Escape') await key('Escape');
    else await press(how.startsWith('Skip') ? 'Skip' : how);
    await passes(200);
    expect([said(), !!document.querySelector('.ar')]).toEqual([0, true]);
    await passes(200);
    expect(said()).toBe(1);
    await passes(1_700);
    expect(around.read()).toBeNull();
  },
);

// Catches: a desk that stays over everything, or drawn smaller, after it stood in the window.
it.each(['Escape', 'Open my desk'])('leaves nothing on the desk that stood in the window when it ends with %s', async (how) => {
  const page = PAGES.findIndex((one) => one.tries) + 1;
  await opens(page);
  // Their first letter is the search line's own, and the living desk stands where the film was.
  await key('g');
  await passes(600);
  // Theirs stands there now, so the word for the example is gone.
  expect(document.querySelector<HTMLElement>('.ar')!.dataset['theirs']).toBe('');
  const desk = document.querySelector<HTMLElement>('.summit')!;
  expect(desk.style.transform).toContain('scale');
  if (how === 'Escape') await key(how);
  else for (let i = page; i <= PAGES.length; i++) await press(i === PAGES.length ? how : 'Continue');
  await passes(400);
  expect(around.read()).toBeNull();
  expect(desk.style.cssText).toBe('');
  expect(desk.className).toBe('summit');
});

// Catches: a film that runs on unseen under their own desk, and a step that does nothing to be seen while that desk stands there.
it('lets the film wait while their own desk stands over it, and a step brings the film back', async () => {
  const page = PAGES.findIndex((one) => one.tries) + 1;
  await opens(page);
  const paused = vi.fn(),
    all = document.querySelector<HTMLElement>('.ar')!;
  film().pause = paused;
  await key('g');
  await passes(600);
  expect(all.dataset['theirs']).toBe('');
  expect(paused).toHaveBeenCalled();
  const before = played.length,
    step = PAGES[page - 1]!.steps[1]!;
  await press(step.title);
  await passes(400);
  expect(all.dataset['theirs']).toBeUndefined();
  expect(document.querySelector<HTMLElement>('.summit')!.style.cssText).toBe('');
  expect([played.length, film().currentTime]).toEqual([before + 1, step.from]);
});

// Catches: ⌘ on a keyboard that has none, or the keys lying on “Enter” while that is pressed in the film.
it('shows the keys of the keyboard in front of them, and moves them by the clock of the film', async () => {
  const page = PAGES.findIndex((one) => one.keys?.some(({ as }) => as === 'field')) + 1;
  await opens(page);
  const field = live('.ar-keys.field')[0]!,
    seenAt = async (t: number) => {
      film().currentTime = t;
      await act(async () => void (await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)))));
      return Number(field.style.opacity);
    };
  expect([...field.children].map((one) => one.textContent)).toEqual(['Ctrl', 'K']);
  expect(await seenAt(0.5)).toBe(0);
  expect(await seenAt(2)).toBe(1);
  expect(await seenAt(2.5)).toBe(0);
  await act(async () => void film().dispatchEvent(new Event('ended')));
  expect(Number(field.style.opacity)).toBe(1);
});

// Catches: a page that stays a still picture on a slow line, although its film is here by now.
it.each([8_000, 25_000])('plays a film from its beginning when it comes only after %i ms, and nobody pressed anything', async (ms) => {
  let comes = (): void => undefined;
  vi.stubGlobal(
    'fetch',
    vi.fn((src: string) => new Promise((ok) => (comes = () => ok(new Response(src))))),
  );
  await opens(1);
  await passes(ms);
  expect(played).toEqual([]);
  await act(async () => comes());
  await passes(100);
  expect([played.length, seen(), film().currentTime]).toEqual([1, 'film', 0]);
});

// Catches: a film that breaks off in the middle and begins anew, or gives up although there is another file of it.
it('goes on from the same second with the other file of a film that breaks off', async () => {
  await opens(1);
  const one = film();
  one.currentTime = 7.5;
  await act(async () => void one.dispatchEvent(new Event('error')));
  await passes(100);
  expect([seen(), film().currentTime]).toEqual(['film', 7.5]);
  const asked = vi.mocked(fetch).mock.calls.map(([src]) => src);
  for (const { src } of REEL.files) expect(asked.filter((it) => it === src)).toHaveLength(1);
  await act(async () => void one.dispatchEvent(new Event('error')));
  await passes(100);
  expect(seen()).toBe('finished');
});

// Catches: steps and “Play” that do nothing after a film broke for good.
it('tries a broken film again when a step or Play is pressed', async () => {
  await opens(1);
  const breaks = async () => {
    for (const _ of REEL.files) {
      await act(async () => void film().dispatchEvent(new Event('error')));
      await passes(100);
    }
  };
  await breaks();
  expect(seen()).toBe('finished');
  const step = PAGES[0]!.steps[2]!;
  await press(step.title);
  expect([seen(), film().currentTime]).toEqual(['film', step.from]);
  await breaks();
  expect(marked()).toBe(step.title);
  await press('Play');
  expect(seen()).toBe('film');
});
it('marks the step that is pressed where this browser plays no film at all', async () => {
  HTMLMediaElement.prototype.canPlayType = () => '';
  await opens(1);
  const step = PAGES[0]!.steps[1]!;
  await press(step.title);
  expect(seen()).toBe('finished');
  expect(marked()).toBe(step.title);
});

// Catches: a real desk in the window that hears no press, under words that still speak of the examples.
it('says that their real desk stands there, leads back to the examples, and opens the desk where that is pressed', async () => {
  const page = PAGES.findIndex((one) => one.tries) + 1,
    line = () => live('.ar-words .says')[0]!.textContent;
  await opens(page);
  await key('g');
  await passes(300);
  expect(line()).toContain('Your active desk');
  await press('Try another');
  await passes(400);
  expect(line()).toContain(PAGES[page - 1]!.after);
  expect(live('.ar-answer').length).toBe(PAGES[page - 1]!.tries!.length);
  await key('g');
  await passes(300);
  const desk = document.querySelector<HTMLElement>('.summit')!;
  // The second press of a double press on an example opens nothing.
  await act(async () => desk.click());
  await passes(200);
  expect(around.read()).toBe('open');
  await passes(800);
  await act(async () => desk.click());
  await passes(300);
  expect(around.read()).toBeNull();
});

// Catches: “press it anywhere” that does nothing on the pages after it.
it.each([1, 3, 5])('leads from page %i to the search line, ready to type, when its keys are pressed', async (page) => {
  await opens(page);
  const search = document.querySelector<HTMLElement>('.summit .search')!,
    asked = vi.fn();
  search.dataset['goes'] = 'search';
  search.addEventListener('click', asked);
  await act(
    async () =>
      void document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true })),
  );
  await passes(400);
  expect(headline()).toEqual([PAGES.find((one) => one.tries)!.headline]);
  expect(asked).toHaveBeenCalledOnce();
});

// Catches: only the last letter in the line, or none, after Ctrl K and quick hands (real Chrome on Windows, 29 Dec 2026), and Ctrl K left to the browser on the welcome.
it.each(everywhere.flatMap((page) => [0, 25, 260].map((every) => [page, every] as const)))(
  'holds every letter typed right after Ctrl K on page %i, one each %i ms, and nothing behind hears them',
  async (page, every) => {
    await opens(page);
    const asked = lineComes(),
      heard: string[] = [],
      behind = (e: KeyboardEvent): void => void ((e.target as Element).closest('dialog') || heard.push(e.key));
    addEventListener('keydown', behind);
    // Without a pause nothing is drawn between Ctrl K and the last letter.
    await act(async () => {
      expect(hits('k', { ctrlKey: true }).defaultPrevented).toBe(true);
      if (!every) for (const one of '10 charts majors 15m') hits(one);
    });
    if (every) await writes('10 charts majors 15m', every);
    await passes(600);
    removeEventListener('keydown', behind);
    expect(inLine()).toBe('10 charts majors 15m');
    expect(asked).toHaveBeenCalledOnce();
    expect(headline()).toEqual([PAGES[TRIED - 1]!.headline]);
    expect(heard).toEqual([]);
  },
);
/** Their desk isn't here for so long. */
async function late(page: number) {
  await opens(page);
  document.querySelector('.box')!.remove();
  const asked = lineComes();
  return {
    asked,
    comes: async () => {
      document.querySelector('.summit')!.insertAdjacentHTML('beforeend', '<div class="box"></div>');
      await passes(300);
    },
  };
}
it('holds them just the same when they begin without Ctrl K, take letters back and press it again', async () => {
  const desk = await late(TRIED);
  await writes('10 charxx');
  await act(async () => {
    hits('Backspace');
    hits('Backspace');
    hits('Shift');
    expect(hits('k', { ctrlKey: true, repeat: true }).defaultPrevented).toBe(true);
  });
  await writes('ts');
  await desk.comes();
  expect(inLine()).toBe('10 charts');
  await writes(' 15m');
  await passes(3_000);
  expect(inLine()).toBe('10 charts 15m');
  expect(desk.asked).toHaveBeenCalledOnce();
});

// Catches: two seconds before an unseen line, for a chart that nobody who types is waiting for.
it('opens the line soon although their desk is not whole yet', async () => {
  await late(TRIED);
  await asksForLine();
  await writes('gold');
  await passes(500);
  expect(inLine()).toBe('gold');
});

// Catches: Enter on the way to the line that leaves the page, or acts on words nobody has seen yet.
it('lets Enter do nothing until the line stands', async () => {
  const desk = await late(TRIED);
  await asksForLine();
  await writes('long eth risk $100');
  await act(async () => expect(hits('Enter').defaultPrevented).toBe(true));
  await act(async () => expect(hits('Tab').defaultPrevented).toBe(true));
  const heard = vi.fn();
  document.querySelector('.summit')!.addEventListener('keydown', heard);
  await desk.comes();
  expect(headline()).toEqual([PAGES[TRIED - 1]!.headline]);
  expect(inLine()).toBe('long eth risk $100');
  expect(heard).not.toHaveBeenCalled();
});

// Catches: a line that opens by itself after they turned away from it, with words from before.
it.each(['Escape', 'Continue', 'Back', 'a step'])('forgets the line and what was typed for it at %s', async (how) => {
  const desk = await late(TRIED);
  await asksForLine();
  await writes('sbsb');
  if (how === 'Escape') await act(async () => void hits(how));
  else await press(how === 'a step' ? PAGES[TRIED - 1]!.steps[0]!.title : how);
  await desk.comes();
  await passes(3_000);
  expect(around.read()).toBe('open');
  expect(desk.asked).not.toHaveBeenCalled();
  expect(document.querySelector('.ar-held')).toBeNull();
  await asksForLine();
  await passes(600);
  expect(inLine()).toBe('');
});
it('opens the search on their desk for whoever asks for it after they left', async () => {
  const desk = await late(2);
  await key('Escape');
  await asksForLine();
  await writes('gold');
  await desk.comes();
  await passes(500);
  expect(around.read()).toBeNull();
  expect(inLine()).toBe('gold');
});

// Catches: two examples pressed one after the other that write into each other.
it('writes only the example that was pressed last', async () => {
  const desk = await late(TRIED);
  await act(async () => void film().dispatchEvent(new Event('ended')));
  const answer = (words: string) => live('.ar-answer')[PAGES[TRIED - 1]!.tries!.findIndex((one) => one.words === words)]!;
  await act(async () => answer('gold').click());
  await act(async () => answer('btc 1m 15m 4h with book').click());
  await desk.comes();
  await passes(3_000);
  expect(inLine()).toBe('btc 1m 15m 4h with book');
  expect(desk.asked).toHaveBeenCalledOnce();
});

// Catches: the rest of an example that comes into a line they opened anew.
it('writes nothing more once the line is closed', async () => {
  document.body.innerHTML = '<dialog open><input role="combobox"></dialog>';
  const gone = vi.fn();
  says('ten charts of the majors', gone);
  await passes(300);
  const line = document.querySelector('dialog')!;
  line.remove();
  line.dispatchEvent(new Event('close'));
  await passes(1);
  document.body.innerHTML = '<dialog open><input role="combobox"></dialog>';
  await passes(3_000);
  expect(inLine()).toBe('');
  expect(gone).toHaveBeenCalledOnce();
});
// Catches: half an example, and a Continue nobody hears, where the search's own files come while it is being written.
it('goes on in the real line when that takes the place of the first one', async () => {
  document.body.innerHTML = '<dialog open><input role="combobox"></dialog>';
  const gone = vi.fn();
  says('ten charts of the majors', gone);
  await passes(300);
  const first = document.querySelector('dialog')!,
    half = first.querySelector('input')!.value;
  document.body.innerHTML = '<dialog open><input role="combobox"></dialog>';
  document.querySelector('input')!.value = half;
  first.dispatchEvent(new Event('close'));
  await passes(3_000);
  expect(half.length).toBeGreaterThan(0);
  expect(inLine()).toBe('ten charts of the majors');
  expect(gone).not.toHaveBeenCalled();
  const line = document.querySelector('dialog')!;
  line.remove();
  line.dispatchEvent(new Event('close'));
  await passes(1);
  expect(gone).toHaveBeenCalledOnce();
});

// Catches: an idea out of a chat that reaches the line as if it were typed, so that it would be read as something else.
it('gives the line what they pasted on the way as one piece', async () => {
  const desk = await late(TRIED),
    pasted = vi.fn();
  document.addEventListener('paste', pasted);
  await asksForLine();
  const held = document.querySelector<HTMLInputElement>('.ar-held')!;
  await act(async () => {
    held.dispatchEvent(new Event('paste'));
    held.value = 'LONG $ETH SL 2%';
  });
  await desk.comes();
  document.removeEventListener('paste', pasted);
  expect(pasted).toHaveBeenCalledOnce();
  expect(pasted.mock.calls[0]![0].clipboardData.getData('text/plain')).toBe('LONG $ETH SL 2%');
  expect(inLine()).toBe('LONG $ETH SL 2%');
});

// Catches: a pasted idea read as typed words, because the line had already heard a letter itself.
it('gives it as one piece also where the line has heard the letter after it', async () => {
  document.body.innerHTML = '<dialog open><input role="combobox" value="0"></dialog>';
  const pasted = vi.fn();
  document.querySelector('input')!.addEventListener('paste', pasted);
  says(
    '',
    () => undefined,
    false,
    () => ({ words: 'LONG $ETH risk $10', at: [18, 18], pasted: true }),
  );
  await passes(50);
  expect(pasted.mock.calls[0]![0].clipboardData.getData('text/plain')).toBe('LONG $ETH risk $100');
  expect(inLine()).toBe('LONG $ETH risk $100');
});

// Catches: Enter pressed while an example is still being typed, which asked for half of it.
it.each(['ten charts of the majors', 'pasted'])(
  'reads the whole sentence when Enter comes while it is still being written: %s',
  async (what) => {
    document.body.innerHTML = '<dialog open><input role="combobox"></dialog>';
    const at = document.querySelector('input')!,
      read = vi.fn();
    at.addEventListener('paste', (e) => (at.value = e.clipboardData?.getData('text/plain') ?? ''));
    at.parentElement!.addEventListener('keydown', () => read(at.value));
    says(what, () => undefined, what === 'pasted');
    await passes(what === 'pasted' ? 50 : 300);
    expect(at.value).not.toBe(what);
    at.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(read).toHaveBeenCalledWith(what);
    await passes(3_000);
    expect(at.value).toBe(what);
  },
);

// Catches: a film that runs on where nobody looks, or stands still after they come back.
it('waits while its tab is behind others, and goes on after', async () => {
  const paused = vi.fn();
  HTMLMediaElement.prototype.pause = paused;
  await opens(1);
  const turns = async (hidden: boolean) => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: hidden });
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: hidden ? 'hidden' : 'visible' });
    await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
  };
  paused.mockClear();
  const before = played.length;
  await turns(true);
  expect(paused).toHaveBeenCalled();
  expect(played.length).toBe(before);
  await turns(false);
  expect(played.length).toBe(before + 1);
});

// Catches: a finished picture whose answers can be pressed, and nothing that says so.
it('says what can be done with the finished picture once it stands there, and not before', async () => {
  const page = PAGES.findIndex((one) => one.after) + 1,
    line = () => live('.ar-words .says p')[0]!.textContent;
  await opens(page);
  expect(line()).toBe(PAGES[page - 1]!.line);
  await act(async () => void film().dispatchEvent(new Event('ended')));
  expect(line()).toBe(PAGES[page - 1]!.after);
  await press(PAGES[page - 1]!.steps[0]!.title);
  expect(line()).toBe(PAGES[page - 1]!.line);
});

// Catches: an answer that looks like the others and does nothing for whoever has no account.
it('gives whoever has no account an answer to every press', async () => {
  const page = PAGES.findIndex((one) => one.tries?.some((each) => each.own));
  await opens(page + 1);
  await act(async () => void film().dispatchEvent(new Event('ended')));
  const answers = live('.ar-answer');
  expect(answers.length).toBe(PAGES[page]!.tries!.length);
  await act(async () => answers[PAGES[page]!.tries!.findIndex((each) => each.own)]!.click());
  await passes(100);
  expect(headline()).toEqual([PAGES[page + 1]!.headline]);
});

// Catches: a page that stands there empty on a slow line, because a film was asked for before the pictures.
it('asks for no film before the pictures of its page and of the next one are there', async () => {
  let come = (): void => undefined;
  const there = new Promise<void>((ok) => (come = ok));
  HTMLImageElement.prototype.decode = () => there;
  await opens(1);
  expect(fetch).not.toHaveBeenCalled();
  expect(headline()).toEqual([]);
  expect(document.querySelector('.ar-words.on h1')!.textContent).toBe(PAGES[0]!.headline);
  await act(async () => come());
  await passes(100);
  expect(fetch).toHaveBeenCalled();
  expect(seen()).toBe('film');
});

// Catches: films nobody waits for any more holding up the one they look at, on a slow line.
it('stops a film that is still on its way once they went on', async () => {
  const asked = new Map<string, AbortSignal>();
  vi.stubGlobal(
    'fetch',
    vi.fn((src: string, how: { signal: AbortSignal }) => {
      asked.set(src, how.signal);
      return new Promise((_, no) => how.signal.addEventListener('abort', () => no(new Error('stopped'))));
    }),
  );
  const stopped = (i: number) => PAGES[i]!.film.files.some((file) => asked.get(file.src)?.aborted);
  await opens(1);
  expect(stopped(0)).toBe(false);
  await press('Continue');
  expect(stopped(0)).toBe(true);
  expect(stopped(1)).toBe(false);
  await press('Back');
  expect(headline()).toEqual([PAGES[0]!.headline]);
  expect(seen()).toBe('first');
});

// Catches: Continue that needs a second press because the search line lay over the page.
it('hears Continue at the first press while the search line is open', async () => {
  const page = PAGES.findIndex((one) => one.tries) + 1;
  await opens(page);
  const line = document.createElement('dialog');
  line.innerHTML = '<input role="combobox">';
  line.addEventListener('click', () => line.close());
  const search = document.querySelector<HTMLElement>('.summit .search')!;
  search.dataset.goes = 'search';
  search.addEventListener('click', () => {
    document.body.append(line);
    line.setAttribute('open', '');
  });
  await key('g');
  await passes(300);
  expect(line.querySelector('input')!.value).toBe('g');
  document.elementFromPoint = () => live('.ar-button')[0]!;
  await act(async () => line.click());
  await passes(200);
  expect(headline()).toEqual([PAGES[page]!.headline]);
});
