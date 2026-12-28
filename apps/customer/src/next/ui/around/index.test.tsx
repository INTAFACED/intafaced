// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { around, SEEN } from '../../base/around.ts';
import { PAGES } from './pages.ts';
import Around from './index.tsx';

const REEL = PAGES[0]!.film;
const partial = <T,>(one: Partial<T>): T => one as T;
let root: Root | null = null,
  /** What the server does with a film. */ line: 'gives' | 'refuses' | 'hangs' = 'gives',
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
        : Promise.resolve(new Response(line === 'gives' ? src : null, { status: line === 'gives' ? 200 : 404 })),
    ),
  );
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
});

/** The clock of the test goes on by so much. Nothing here waits. */
const passes = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
async function opens(page = 0) {
  const at = document.body.appendChild(document.createElement('div'));
  around.show();
  root = createRoot(at);
  await act(async () => root!.render(<Around />));
  await passes(100);
  for (let i = 0; i < page; i++) await press(i ? 'Continue' : 'Get started');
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
const headline = () => live('h1').map((one) => one.textContent);
const film = () => live('.ar-film video')[0] as HTMLVideoElement;
/** Which picture stands there: the film itself, its first one or its finished one. */
const seen = () => {
  const all = live('.ar-film > .shown');
  return all.at(-1)!.tagName === 'VIDEO' ? 'film' : all.at(-1)!.getAttribute('src') === REEL.last ? 'finished' : 'first';
};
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
  await press('Get started');
  for (const page of PAGES) {
    expect(says(), page.id).toBe(true);
    if (page !== PAGES.at(-1)) await press('Continue');
  }
});

it('leads through every page and back again, and ends at the desk', async () => {
  await opens();
  expect(headline()).toEqual(['Welcome to INTAFACED']);
  await press('Get started');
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

// Catches: the page they leave jumping back to its first picture while it can still be seen, where the next one takes long to be drawn.
it('keeps the picture of the page they leave until the next one has covered it', async () => {
  await opens(1);
  const left = film();
  left.currentTime = 4;
  HTMLImageElement.prototype.decode = () => new Promise(() => undefined);
  await press('Continue');
  await passes(2_000);
  expect(left.currentTime).toBe(4);
  await passes(1_000);
  expect(left.currentTime).toBe(0);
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
  await press('Get started');
  const start = performance.now(),
    moves = all.filter((one) => vi.mocked(one.pause).mock.calls.length);
  expect(moves.length).toBeGreaterThan(5);
  // The page is held up for a whole second: the way goes on where it was.
  for (const late of [1_000, 1_016]) draws.splice(0).forEach((draw) => draw(start + late));
  const times = new Set(moves.map((one) => Math.round(Number(one.currentTime))));
  expect(times).toEqual(new Set([66]));
});

// Catches: an empty window, or steps nobody can read, where a film is refused, never comes or can't be played.
it.each(['refuses', 'hangs', 'breaks', 'reduced motion'] as const)(
  'shows the finished picture and every word where the film %s',
  async (how) => {
    if (how === 'reduced motion') calm = true;
    else if (how !== 'breaks') line = how;
    await opens(1);
    if (how === 'hangs') {
      expect(seen()).toBe('first');
      await passes(3_600);
    }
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
  expect(seen()).toBe('first');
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
