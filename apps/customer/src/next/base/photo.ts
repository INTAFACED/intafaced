/**
 * A picture of a part of the page, exactly as it stands. The browser draws it from a copy of the elements with the page's own sheets and letters inside, in the
 * screen's own dots, so later it lies on the same place to the pixel. `change` may take things out of the copy first. The page itself is never touched.
 *
 * It takes a moment of the page's time, so it belongs in one that nobody uses. A browser that can't do it throws, and then there is no picture.
 */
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

const named = (family: string): string => family.replace(/["']/g, '');
async function look(): Promise<string> {
  const used = new Set([...document.fonts].filter((one) => one.status === 'loaded').map((one) => named(one.family))),
    rules: (string | Promise<string>)[] = [];
  for (const sheet of document.styleSheets) {
    if (sheet.disabled) continue;
    for (const rule of sheet.cssRules) {
      if (!(rule instanceof CSSFontFaceRule)) {
        rules.push(rule.cssText);
        continue;
      }
      const at = /url\((["']?)([^"')]+)\1\)/.exec(rule.style.getPropertyValue('src'))?.[2];
      if (at && used.has(named(rule.style.getPropertyValue('font-family'))))
        rules.push(inside(new URL(at, sheet.href ?? document.baseURI).href).then((data) => rule.cssText.replace(at, data)));
    }
  }
  const css = (await Promise.all(rules)).join('\n');
  return `${written(css, (query) => matchMedia(query).matches, devicePixelRatio)}
*, *::before, *::after { animation: none !important; transition: none !important; caret-color: transparent !important }`;
}

/** What decides where a canvas stands. Its picture takes its place under another name, so rules made for `canvas` no longer reach it. */
const PLACE =
  'position inset width height max-width max-height margin z-index display opacity transform flex grid-area box-sizing border-radius'.split(
    ' ',
  );
/** The part of the page once more, with what a plain copy leaves out. */
function copied(room: HTMLElement): { copy: HTMLElement; come: Promise<unknown>[] } {
  const copy = room.cloneNode(true) as HTMLElement,
    to = copy.querySelectorAll('*'),
    come: Promise<unknown>[] = [];
  room.querySelectorAll('*').forEach((a, i) => {
    const b = to[i]!;
    if (a instanceof HTMLCanvasElement) {
      if (!a.width || !a.height || !a.offsetWidth) return b.remove();
      const drawn = document.createElement('img'),
        is = getComputedStyle(a);
      for (const { name, value } of a.attributes) if (name !== 'width' && name !== 'height') drawn.setAttribute(name, value);
      for (const one of PLACE) drawn.style.setProperty(one, is.getPropertyValue(one));
      b.replaceWith(drawn);
      come.push(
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
  return { copy, come };
}

const dots = (side: number): number => Math.ceil(side * devicePixelRatio - 0.01);
export async function photo(room: HTMLElement, change: (copy: HTMLElement) => void): Promise<string> {
  const sharp = devicePixelRatio,
    [w, h] = [dots(innerWidth), dots(innerHeight)],
    { copy, come } = copied(room);
  change(copy);
  // Whatever it stands in decides on its look too, but nothing of what stands beside it.
  let page = copy;
  for (let up = room.parentElement; up; up = up.parentElement) {
    const one = up.cloneNode(false) as HTMLElement;
    one.append(page);
    page = one;
  }
  // Drawn large rather than enlarged: a page rounds its lines to the screen's dots.
  page.style.cssText = shared(page.style.cssText, sharp);
  page.style.setProperty('zoom', String((Number(document.documentElement.style.zoom) || 1) * sharp));
  const style = document.createElement('style'),
    [css] = await Promise.all([look(), ...come]);
  style.textContent = css;
  page.prepend(style);
  const image = new Image(),
    size = `width="${w}" height="${h}"`,
    text = new XMLSerializer().serializeToString(page);
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" ${size}><foreignObject ${size}>${text}</foreignObject></svg>`)}`;
  await image.decode();
  const canvas = new OffscreenCanvas(w, h);
  canvas.getContext('2d', { alpha: false })!.drawImage(image, 0, 0);
  // Without loss: these are letters and lines.
  const blob = await canvas.convertToBlob({ type: 'image/webp', quality: 1 });
  if (blob.type !== 'image/webp') throw new Error('not packed');
  return inBase64(blob);
}
