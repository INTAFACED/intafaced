type Kept = { chain: readonly Element[]; styles: Map<string, string>; colours: Map<string, string> };

let kept = new WeakMap<Element, Kept>();
let watch: { above: MutationObserver; sizes: ResizeObserver; seen: WeakSet<Element> } | null = null;

const forget = () => {
  kept = new WeakMap();
};

const NON_STYLE_ATTRS = new Set([
  'data-view-high',
  'data-view-low',
  'data-view-words',
  'data-bars',
  'data-first',
  'data-last',
  'data-price-lines',
  'data-testid',
  'tabindex',
  'role',
]);

const affectsStyle = (name: string | null): boolean => name === null || (!NON_STYLE_ATTRS.has(name) && !name.startsWith('aria-'));

const reallyChanged = (changes: readonly MutationRecord[]) =>
  changes.some(
    ({ type, target, attributeName, oldValue }) =>
      type !== 'attributes' || (affectsStyle(attributeName) && (target as Element).getAttribute(attributeName ?? '') !== oldValue),
  );

const SYSTEM_LOOK = [
  '(prefers-contrast: more)',
  '(forced-colors: active)',
  '(prefers-reduced-transparency: reduce)',
  '(prefers-color-scheme: dark)',
];

function startWatch() {
  const above = new MutationObserver((changes) => {
    if (reallyChanged(changes)) forget();
  });
  above.observe(document.head, { childList: true });
  document.addEventListener('load', (event) => event.target instanceof HTMLLinkElement && forget(), true);
  window.addEventListener('resize', forget);
  for (const query of SYSTEM_LOOK) window.matchMedia?.(query).addEventListener?.('change', forget);
  return { above, sizes: new ResizeObserver(forget), seen: new WeakSet<Element>() };
}

function chainOf(box: Element): Element[] {
  const chain: Element[] = [];
  for (let at: Element | null = box; at; at = at.parentElement) chain.push(at);
  return chain;
}

function standsWhereItStood(box: Element, chain: readonly Element[]): boolean {
  let at: Element | null = box;
  for (const was of chain) {
    if (at !== was) return false;
    at = at.parentElement;
  }
  return at === null;
}

/**
 * What the page says about a box, asked once and kept until something that can change the answer changes. Asking makes the
 * browser lay out the whole page when anything on it has just changed, and a chart asks at each price (issue 16851). An
 * attribute or a child of the box or of anything around it is seen in the same call, before the observer reports it; a new
 * place too. A size, a stylesheet and the person's system settings are reported by the browser before the next drawing.
 */
function keptOf(box: Element): Kept {
  if (typeof MutationObserver === 'undefined' || typeof ResizeObserver === 'undefined')
    return { chain: [], styles: new Map(), colours: new Map() };
  watch ??= startWatch();
  if (reallyChanged(watch.above.takeRecords())) forget();
  const held = kept.get(box);
  if (held && standsWhereItStood(box, held.chain)) return held;
  const chain = chainOf(box);
  for (const at of chain) {
    if (watch.seen.has(at)) continue;
    watch.seen.add(at);
    watch.above.observe(at, { attributes: true, attributeOldValue: true });
    watch.sizes.observe(at);
  }
  const fresh: Kept = { chain, styles: new Map(), colours: new Map() };
  kept.set(box, fresh);
  return fresh;
}

function from(held: Map<string, string>, name: string, ask: () => string): string {
  const known = held.get(name);
  if (known !== undefined) return known;
  const value = ask();
  held.set(name, value);
  return value;
}

export function boxStyle(box: Element | null | undefined): (property: string) => string {
  if (typeof document === 'undefined') return () => '';
  const asked = box ?? document.documentElement;
  return (property) => from(keptOf(asked).styles, property, () => getComputedStyle(asked).getPropertyValue(property).trim());
}

export function boxColours(box: Element | null | undefined): (token: string) => string {
  if (typeof document === 'undefined') return () => '';
  const asked = box ?? document.documentElement;
  const style = boxStyle(asked);
  return (token) => from(keptOf(asked).colours, token, () => chartColour(style(token)));
}

const PARSEABLE = /^(#[0-9a-f]+|(rgba?|hsla?)\(.*\)|[a-z]+)$/i;

let painter: CanvasRenderingContext2D | null | undefined;

function chartColour(value: string): string {
  if (value === '' || PARSEABLE.test(value)) return value;
  if (painter === undefined) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    try {
      painter = canvas.getContext('2d', { willReadFrequently: true });
    } catch {
      painter = null;
    }
  }
  if (!painter) return value;
  painter.clearRect(0, 0, 1, 1);
  painter.fillStyle = value;
  painter.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = painter.getImageData(0, 0, 1, 1).data;
  return `rgba(${r}, ${g}, ${b}, ${Math.round(((a ?? 0) / 255) * 1000) / 1000})`;
}
