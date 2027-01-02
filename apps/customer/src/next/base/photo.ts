/**
 * A picture of a part of the page, exactly as it stands. The browser draws it from a copy of the elements with the page's own sheets and letters inside, in the
 * screen's own dots, so later it lies on the same place to the pixel. `change` may take things out of the copy first, and `more` is a sheet that only the
 * picture has. The page itself stays as it is.
 *
 * It takes the page's time, so it belongs in a moment that nobody uses, and it gives the page a turn between two steps: sixteen charts in one go stood still
 * for a tenth of a second and more. Whoever asks looks whether the room was touched meanwhile. A browser that can't do it throws, and then there is no picture.
 */
import { pageZoom } from './page-zoom';

/** Nobody waits for a page that is out of sight, and a timer there comes a second late. */
const turn = (): Promise<void> | void => (document.visibilityState === 'hidden' ? undefined : new Promise((go) => void setTimeout(go)));
const inBase64 = (blob: Blob): Promise<string> =>
  new Promise((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done(String(reader.result));
    reader.onerror = () => fail(new Error('not read'));
    reader.readAsDataURL(blob);
  });
/** The files a picture needs lie in the browser's cache by then. */
const files = new Map<string, Promise<string>>();
function inside(at: string): Promise<string> {
  let one = files.get(at);
  if (!one) {
    one = fetch(at, { cache: 'force-cache' }).then(async (got) => {
      if (!got.ok) throw new Error('not there');
      return inBase64(await got.blob());
    });
    files.set(at, one);
    one.catch(() => files.delete(at));
  }
  return one;
}

/** Inside a picture there is no mouse, no wish and no window, so what the browser tells this page is written in. */
const ASKED = /@media\b([^{;]+)\{/g,
  /** It is drawn in the screen's dots, so a share of the window is that many times too large there. */
  SHARE = /(\d*\.?\d+)(?=[dls]?v(?:w|h|min|max)\b)/g;
const shared = (css: string, sharp: number): string => css.replace(SHARE, (n) => String(Number(n) / sharp));
export const written = (css: string, is: (query: string) => boolean, sharp: number): string =>
  shared(css, sharp)
    .replace(ASKED, (_, query: string) => (is(query.trim()) ? '@media all{' : '@media not all{'))
    .replace(/:root\b/g, ':is(:root, html)');

const named = (family: string): string => family.trim().replace(/["']/g, '');
const FACE = /@font-face\s*\{[^}]*\}/g;
/**
 * A sheet as it was written, for a picture: with those of its letters inside that the page really uses. The browser's own `cssText` won't do, because it leaves
 * out a `font` that has a variable in it. The letters go in last, so nothing that looks for a unit ever finds one in them.
 */
export async function packed(
  css: string,
  used: ReadonlySet<string>,
  change: (css: string) => string,
  get: (at: string) => Promise<string>,
): Promise<string> {
  const faces: string[] = [],
    rules = change(css.replace(FACE, (one) => (faces.push(one), ''))),
    letters = faces.map(async (one) => {
      const at = /url\((["']?)([^"')]+)\1\)/.exec(one)?.[2];
      if (!at) return one;
      return used.has(named(/font-family:([^;}]+)/.exec(one)?.[1] ?? '')) ? one.replace(at, await get(at)) : '';
    });
  return [...(await Promise.all(letters)), rules].join('\n');
}
const texts = new Map<string, Promise<string>>();
function textOf(at: string): Promise<string> {
  let one = texts.get(at);
  if (!one) {
    one = fetch(at, { cache: 'force-cache' }).then((got) => (got.ok ? got.text() : Promise.reject(new Error('not there'))));
    texts.set(at, one);
    one.catch(() => texts.delete(at));
  }
  return one;
}
async function look(): Promise<string> {
  const used = new Set([...document.fonts].filter((one) => one.status === 'loaded').map((one) => named(one.family))),
    is = (query: string): boolean => matchMedia(query).matches,
    sheets = [...document.styleSheets].filter((one) => !one.disabled && (!one.media.length || is(one.media.mediaText))),
    all = sheets.map(async ({ href, ownerNode }) =>
      packed(
        href ? await textOf(href) : (ownerNode?.textContent ?? ''),
        used,
        (css) => written(css, is, devicePixelRatio),
        (at) => inside(new URL(at, href ?? document.baseURI).href),
      ),
    );
  return `${(await Promise.all(all)).join('\n')}
*, *::before, *::after { animation: none !important; transition: none !important; caret-color: transparent !important }`;
}

/** What decides where a canvas stands. Its picture takes its place under another name, so rules made for `canvas` no longer reach it. */
const PLACE =
  'position inset width height max-width max-height margin z-index display opacity transform flex grid-area box-sizing border-radius'.split(
    ' ',
  );
/** The part of the page once more, with what a plain copy leaves out. */
function copied(room: HTMLElement): { copy: HTMLElement; come: Promise<unknown>[]; draws: (() => Promise<unknown>)[] } {
  const copy = room.cloneNode(true) as HTMLElement,
    to = copy.querySelectorAll('*'),
    come: Promise<unknown>[] = [],
    draws: (() => Promise<unknown>)[] = [];
  room.querySelectorAll('*').forEach((a, i) => {
    const b = to[i]!;
    if (a instanceof HTMLCanvasElement) {
      // What the graphics chip drew for the page's ground is gone by now, and nobody can ask for it.
      if (!a.width || !a.height || !a.offsetWidth || a.classList.contains('pool')) return b.remove();
      const drawn = document.createElement('img'),
        is = getComputedStyle(a);
      for (const { name, value } of a.attributes) if (name !== 'width' && name !== 'height') drawn.setAttribute(name, value);
      for (const one of PLACE) drawn.style.setProperty(one, is.getPropertyValue(one));
      b.replaceWith(drawn);
      draws.push(() =>
        new Promise<Blob>((go, fail) => a.toBlob((blob) => (blob ? go(blob) : fail(new Error('not drawn')))))
          .then(inBase64)
          .then((data) => (drawn.src = data)),
      );
    } else if (a instanceof HTMLImageElement) {
      if (a.src && !a.src.startsWith('data:'))
        come.push(
          inside(a.src).then(
            (data) => b.setAttribute('src', data),
            () => b.removeAttribute('src'),
          ),
        );
    } else if (a instanceof HTMLSelectElement) b.querySelectorAll('option').item(a.selectedIndex)?.setAttribute('selected', '');
    else if (a instanceof HTMLElement) {
      if (a.scrollTop || a.scrollLeft)
        for (const one of b.children) (one as HTMLElement).style.translate = `${-a.scrollLeft}px ${-a.scrollTop}px`;
      // Bars that lie over a list show only while it is scrolled.
      if (a.clientHeight && a.scrollHeight > a.clientHeight && a.offsetWidth - a.clientWidth < 4)
        (b as HTMLElement).style.setProperty('scrollbar-width', 'none', 'important');
    }
  });
  return { copy, come, draws };
}

/** Safari before 27 lays an enlarged page out otherwise: a letter's distance is enlarged twice there, and rules for narrow boxes go by the wrong width. */
export function enlarges(): boolean {
  const one = document.createElement('i'),
    wide = (apart: string): number => {
      one.style.letterSpacing = apart;
      return one.getBoundingClientRect().width;
    };
  one.textContent = 'a';
  one.style.cssText = 'position:absolute;visibility:hidden;zoom:2;font-size:10px';
  document.body.append(one);
  const right = Math.abs(wide('1em') - wide('10px')) < 1;
  one.remove();
  return right;
}

/** `innerHeight` is a round number. The window needn't be one: 730.4 is 913 dots at 1.25. */
const dots = (side: number): number => Math.ceil(side * devicePixelRatio - 0.01);
/** Without loss as long as it is no larger than this, because it holds letters and lines. A large screen's is a little rougher then. */
const MOST = 1_100_000;
const LATER_MS = 500;
/** Every browser does but Safari. */
async function writesWebp(): Promise<boolean> {
  const one = new OffscreenCanvas(1, 1);
  one.getContext('2d');
  return (await one.convertToBlob({ type: 'image/webp' })).type === 'image/webp';
}
export async function photo(room: HTMLElement, change: (copy: HTMLElement) => void, more = ''): Promise<Blob> {
  if (!enlarges()) throw new Error('not exact');
  const sharp = devicePixelRatio,
    { width, height } = document.documentElement.getBoundingClientRect(),
    [w, h] = [dots(width), dots(height)],
    { copy, come, draws } = copied(room);
  change(copy);
  if (document.visibilityState === 'hidden') come.push(...draws.map((one) => one()));
  else
    for (const one of draws) {
      await turn();
      await one();
    }
  // Whatever it stands in decides on its look too, but nothing of what stands beside it.
  let page = copy;
  for (let up = room.parentElement; up; up = up.parentElement) {
    const one = up.cloneNode(false) as HTMLElement;
    // The whole picture is drawn at the page's size, so the body doesn't say it once more.
    if (up === document.body) one.style.removeProperty('zoom');
    one.append(page);
    page = one;
  }
  // Drawn large rather than enlarged: a page rounds its lines to the screen's dots.
  page.style.cssText = shared(page.style.cssText, sharp);
  page.style.setProperty('zoom', String(pageZoom() * sharp));
  const style = document.createElement('style'),
    [css] = await Promise.all([look(), ...come]);
  style.textContent = css + shared(more, sharp);
  page.prepend(style);
  const image = new Image(),
    size = `width="${w}" height="${h}"`;
  await turn();
  const text = new XMLSerializer().serializeToString(page);
  await turn();
  // With a blob's own address the browser gives no picture back.
  const at = await inBase64(
    new Blob([`<svg xmlns="http://www.w3.org/2000/svg" ${size}><foreignObject ${size}>${text}</foreignObject></svg>`], {
      type: 'image/svg+xml;charset=utf-8',
    }),
  );
  await turn();
  image.src = at;
  await image.decode();
  await turn();
  const canvas = new OffscreenCanvas(w, h),
    paper = canvas.getContext('2d', { alpha: false })!;
  paper.drawImage(image, 0, 0);
  // Safari looks for the pictures inside only once it draws them, and has them a moment later. Nothing says when.
  if (!(await writesWebp())) {
    await new Promise((go) => setTimeout(go, LATER_MS));
    paper.clearRect(0, 0, w, h);
    paper.drawImage(image, 0, 0);
  }
  // What Safari gives instead of WebP is without loss too, and larger.
  for (const [type, quality] of [
    ['image/webp', 1],
    ['image/webp', 0.9],
    ['image/jpeg', 0.85],
  ] as const) {
    const blob = await canvas.convertToBlob({ type, quality });
    if (blob.size <= MOST) return blob;
  }
  throw new Error('too large');
}
