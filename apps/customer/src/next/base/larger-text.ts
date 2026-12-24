/**
 * The iPhone's setting for larger text (Settings, Display & Brightness, Text Size). A web page has to ask for it: Safari's own
 * `-apple-system-body` is 17 pixels at the normal setting and grows with it. A phone product is drawn to the pixel, so it doesn't
 * grow one word and break the row around it: it is laid out as on a narrower phone, and the browser enlarges the whole page. At the
 * normal setting, and in every browser that has no such setting, nothing is touched.
 */
const NORMAL = 17,
  // The largest of the iPhone's ordinary sizes is 23 pixels. On its smallest screen that leaves 276, and every page is drawn whole there (ui/phone/narrow.css).
  // Whoever needs it larger still enlarges the page with two fingers.
  MOST = 1.36,
  NARROWEST = 276;

/** How much larger: 1 at the normal setting and below it. */
export function largerBy(): number {
  if (!CSS.supports('font', '-apple-system-body')) return 1;
  const probe = document.createElement('i');
  probe.style.cssText = 'position:absolute;visibility:hidden;font:-apple-system-body';
  document.documentElement.append(probe);
  const letters = getComputedStyle(probe).fontSize.replace('px', ''),
    size = Number(letters);
  probe.remove();
  return size > NORMAL + 0.5 ? Math.min(MOST, size / NORMAL) : 1;
}

let drawn = 1;
/** How large the page is drawn by itself: above 1 for somebody who asks for larger text. What two fingers add comes on top of it. */
export const drawnAt = (): number => drawn;

/** Holds the page's viewport at `normal`, or at its larger twin while the person asks for larger text. Returns what lets go of it. */
export function holdViewport(normal: string): () => void {
  let el = document.querySelector<HTMLMetaElement>('meta[name=viewport]');
  if (!el) {
    el = document.createElement('meta');
    el.name = 'viewport';
    document.head.append(el);
  }
  const meta = el,
    before = meta.content,
    root = document.documentElement;
  const ask = () => {
    const by = screen.orientation?.type?.startsWith('landscape') ? 1 : largerBy(),
      width = Math.max(Math.min(NARROWEST, screen.width), Math.round(screen.width / by)),
      scale = (screen.width / width).toFixed(4),
      larger = by > 1 && width < screen.width;
    const next = larger
      ? normal.replace('width=device-width', `width=${width}`).replace(/initial-scale=1\b/, `initial-scale=${scale}`)
      : normal;
    drawn = larger ? Number(scale) : 1;
    root.toggleAttribute('data-larger-text', larger);
    if (meta.content !== next) meta.content = next;
  };
  // The setting is changed in another app: it is asked again when the person comes back.
  const back = () => {
    if (!document.hidden) ask();
  };
  ask();
  document.addEventListener('visibilitychange', back);
  screen.orientation?.addEventListener?.('change', ask);
  return () => {
    document.removeEventListener('visibilitychange', back);
    screen.orientation?.removeEventListener?.('change', ask);
    drawn = 1;
    root.removeAttribute('data-larger-text');
    if (before) meta.content = before;
  };
}
