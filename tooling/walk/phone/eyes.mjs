// What runs inside the page on the phone: finds what a person sees by its name, and says where it lies and what covers it. It only reads.
export function eyes({ want, pattern, flags, nth = -1, box = false }) {
  const PRESS =
    'button, a[href], input, textarea, select, label, summary, [role=button], [role=tab], [role=option], [role=radio], [role=switch], [role=checkbox], [role=link], [role=menuitem], [role=slider], [role=combobox]';
  const flat = (x) => (x ?? '').replace(/\s+/g, ' ').trim();
  // A code is typed into a field that is drawn clear over six boxes.
  const seen = (e) => e.checkVisibility({ visibilityProperty: true, opacityProperty: !box }) && !e.closest('[inert],[data-shut]');
  const says = (e) =>
    flat(
      (e.getAttribute('aria-labelledby') ?? '')
        .split(' ')
        .map((id) => id && document.getElementById(id)?.innerText)
        .filter(Boolean)
        .join(' ') ||
        e.ariaLabel ||
        e.labels?.[0]?.innerText ||
        (e.matches('input, textarea, select') ? e.placeholder || e.name : e.innerText) ||
        e.title,
    );
  const vv = window.visualViewport;
  const view = {
    w: innerWidth,
    h: innerHeight,
    top: vv.offsetTop,
    left: vv.offsetLeft,
    height: vv.height,
    width: vv.width,
    scale: vv.scale,
    dpr: devicePixelRatio,
    path: location.pathname + location.search,
  };
  const fits = (name) => (pattern ? new RegExp(pattern, flags).test(name) : name === want);
  const top = [...document.querySelectorAll('[role=dialog], dialog[open]')].filter(seen).at(-1);
  const all = [...document.querySelectorAll(box ? 'input, textarea, select' : PRESS)].filter((e) => seen(e) && fits(says(e)));
  // What lies in the sheet on top comes before the same words on the page behind it.
  const near = top && all.some((e) => top.contains(e)) ? all.filter((e) => top.contains(e)) : all;
  const e = near.at(nth);
  if (!e) return { view, there: false };
  const r = e.getBoundingClientRect();
  const x = Math.min(Math.max(r.left + r.width / 2, 0), innerWidth);
  const y = r.top + r.height / 2;
  const over = document.elementFromPoint(x, y);
  const mine = over && (e.contains(over) || over.contains(e) || [...(e.labels ?? [])].some((l) => l.contains(over)));
  return {
    view,
    there: true,
    many: near.length,
    name: says(e),
    off: Boolean(e.disabled || e.ariaDisabled === 'true'),
    value: e.value,
    kind: e.tagName.toLowerCase() + (e.type ? `:${e.type}` : ''),
    letters: getComputedStyle(e).fontSize,
    at: { x, y, left: r.left, top: r.top, width: r.width, height: r.height },
    // Inside what the keyboard and the bars leave free.
    free:
      r.right > 0 &&
      r.left < innerWidth &&
      y > vv.offsetTop &&
      y < vv.offsetTop + vv.height &&
      x > vv.offsetLeft &&
      x < vv.offsetLeft + vv.width,
    under: mine
      ? null
      : over
        ? `${over.tagName.toLowerCase()}.${String(over.className?.baseVal ?? over.className).slice(0, 60)} "${flat(over.innerText).slice(0, 60)}"`
        : 'nothing of the page',
  };
}
/** Everything that can be pressed or filled, with what lies outside the free part of the screen marked. */
export function names() {
  const vv = window.visualViewport;
  const seen = (e) => e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && !e.closest('[inert],[data-shut]');
  const top = [...document.querySelectorAll('[role=dialog], dialog[open]')].filter(seen).at(-1) ?? document.body;
  return [...top.querySelectorAll('button, a[href], input, textarea, select, [role=button], [role=tab], [role=option]')]
    .filter(seen)
    .map((e) => {
      const name = (e.ariaLabel || e.labels?.[0]?.innerText || e.innerText || e.placeholder || '').replace(/\s+/g, ' ').trim().slice(0, 50);
      const r = e.getBoundingClientRect();
      const out = r.bottom < vv.offsetTop || r.top > vv.offsetTop + vv.height;
      const low = Math.round(r.height) < 44 ? ` ${Math.round(r.width)}x${Math.round(r.height)}` : '';
      return name
        ? `${e.tagName.toLowerCase()} "${name}"${e.disabled || e.ariaDisabled === 'true' ? ' (off)' : ''}${out ? ' (out)' : ''}${low}`
        : '';
    })
    .filter((x, i, all) => x && all.indexOf(x) === i)
    .join(', ')
    .slice(0, 2500);
}
/** Lays a clear pane over everything, which says where the next touch landed and lets nothing through to the page. */
export function pane() {
  document.getElementById('walk-pane')?.remove();
  const p = document.createElement('div');
  p.id = 'walk-pane';
  p.popover = 'manual';
  p.style.cssText = 'position:fixed;inset:0;width:100vw;height:200vh;margin:0;border:0;padding:0;background:transparent;touch-action:none';
  const stop = (e) => (e.preventDefault(), e.stopPropagation());
  p.addEventListener('touchstart', (e) => (stop(e), (window.__landed = { x: e.touches[0].clientX, y: e.touches[0].clientY })), {
    passive: false,
  });
  for (const k of ['touchend', 'pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'contextmenu']) p.addEventListener(k, stop);
  const open = [...document.querySelectorAll('dialog[open]')].at(-1);
  (open ?? document.body).append(p);
  p.showPopover();
  window.__landed = null;
  return true;
}
export const unpane = () => document.getElementById('walk-pane')?.remove();
export function landed() {
  const l = window.__landed;
  if (l) document.getElementById('walk-pane')?.remove();
  return l;
}
/** Writes down what the page itself hears of each touch, so that a press that did nothing says why. */
export function hear() {
  if (window.__heard) return;
  window.__heard = [];
  const name = (e) => (e?.ariaLabel || e?.innerText || e?.tagName || '').replace(/\s+/g, ' ').slice(0, 30);
  for (const k of [
    'pointerdown',
    'pointerup',
    'pointercancel',
    'click',
    'contextmenu',
    'selectstart',
    'focusin',
    'visibilitychange',
    'pagehide',
    'pageshow',
    'resize',
  ])
    addEventListener(
      k,
      (e) =>
        window.__heard.push(`${Math.round(performance.now())} ${k} ${e.target === window || e.target === document ? '' : name(e.target)}`) >
          300 && window.__heard.shift(),
      true,
    );
  addEventListener('error', (e) => window.__heard.push(`ERROR ${e.message}`));
}
