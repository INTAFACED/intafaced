import { betaDropsLink, type JsxRuntime } from '../../beta-links';

type Make = (type: unknown, props: Record<string, unknown> | null, ...rest: unknown[]) => unknown;
const DROPPED = 'data-beta-dropped';

/**
 * React's runtime as the beta's build draws it (beta-links.ts betaRuntime drops every `<a>` to a room the beta hides),
 * except that a dropped link is drawn as an empty marker naming its href, so a test can read the words left around it.
 */
export function markDropped<R extends JsxRuntime>(real: R): R {
  const guard = (make: Make | undefined): Make | undefined =>
    make &&
    ((type, props, ...rest) =>
      type === 'a' && betaDropsLink(props?.href)
        ? make('i', { [DROPPED]: String(props?.href ?? '') }, ...rest.slice(0, 1))
        : make(type, props, ...rest));
  return { ...real, jsx: guard(real.jsx), jsxs: guard(real.jsxs), jsxDEV: guard(real.jsxDEV) };
}

/** Each dropped link whose element still holds words of its own beside it: `<href>: <words>`. */
export function looseWords(html: string): string[] {
  const page = new DOMParser().parseFromString(html, 'text/html');
  return [...page.querySelectorAll(`[${DROPPED}]`)].flatMap((marker) => {
    const words = [...(marker.parentElement?.childNodes ?? [])]
      .filter((node) => node.nodeType === 3)
      .map((node) => node.textContent ?? '')
      .join('')
      .trim();
    return words ? [`${marker.getAttribute(DROPPED)}: ${words}`] : [];
  });
}

/** Each dropped link that was all its element held, so a bullet or a line is left drawn with nothing in it: `<href>: empty <tag>`. */
export function emptyShells(html: string): string[] {
  const page = new DOMParser().parseFromString(html, 'text/html');
  return [...page.querySelectorAll(`[${DROPPED}]`)].flatMap((marker) => {
    const holder = marker.parentElement;
    if (!holder || holder === page.body) return [];
    const others = [...holder.childNodes].filter((node) => node !== marker && (node.nodeType === 1 || (node.textContent ?? '').trim()));
    return others.length === 0 ? [`${marker.getAttribute(DROPPED)}: empty ${holder.tagName.toLowerCase()}`] : [];
  });
}
