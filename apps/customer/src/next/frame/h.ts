/** Makes an element. A word is always a text, so nothing that was kept or stands in an address can become a part of the page. */
type Kid = Node | string | null;
export function h(tag: string, is: string | Readonly<Record<string, string>> = '', ...kids: readonly Kid[]): HTMLElement {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(typeof is === 'string' ? { class: is } : is)) if (value) el.setAttribute(name, value);
  el.append(...kids.filter((kid) => kid !== null));
  return el;
}
const SVG = 'http://www.w3.org/2000/svg';
/** An icon as `Icon` in `ui/desk/look` draws it. */
export function icon(d: string, size: number, stroke = '1.65'): SVGElement {
  const el = document.createElementNS(SVG, 'svg'),
    path = document.createElementNS(SVG, 'path'),
    is = { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': stroke };
  for (const [name, value] of Object.entries({ ...is, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }))
    el.setAttribute(name, String(value));
  path.setAttribute('d', d);
  el.append(path);
  return el;
}
