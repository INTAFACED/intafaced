export function readDrawn({ root = 'main' } = {}) {
  const scope = document.querySelector(root);
  if (!scope) return { headings: [], sizes: [], dates: [] };
  const away = '[role=dialog],[role=menu],[role=listbox],dialog,[aria-hidden=true],[inert],.app-sheet,.sheet';
  const seen = (e) => {
    if (e.closest(away) || !e.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return false;
    const r = e.getBoundingClientRect();
    return r.width > 1 && r.height > 1;
  };
  const clean = (s) => (s ?? '').replace(/\s+/g, ' ').trim();
  const textsIn = (e) => {
    const out = [];
    const walk = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) if (n.textContent.trim() && seen(n.parentElement)) out.push(n);
    return out;
  };
  const sizeOf = (e) => {
    const [n] = textsIn(e);
    return n ? getComputedStyle(n.parentElement).fontSize : null;
  };
  const all = (s, e = scope) => [...e.querySelectorAll(s)].filter(seen);
  const title = (h) => {
    const c = h.cloneNode(true);
    for (const n of c.querySelectorAll('[class*=count],[class*=tag]')) n.remove();
    return clean(c.textContent);
  };

  const HEADING = 'h2,h3,h4,h5,h6,[role=heading],.app-head,.head';
  const PANEL = '.app-panel,.panel';
  const inner = (h) => {
    const panel = h.parentElement.closest(PANEL);
    return panel !== null && all(HEADING, panel)[0] !== h;
  };
  const heads = all(HEADING).filter((h) => !h.parentElement.closest(HEADING) && !inner(h));
  const bare = all(`${PANEL},section`).filter((p) => !p.querySelector(`h1,${HEADING}`) && !p.parentElement.closest(PANEL));
  const bareName = (p) => clean(p.getAttribute('aria-label') ?? textsIn(p)[0]?.textContent);
  const headings = [...new Set([...heads.map(title), ...bare.map(bareName)])].filter(Boolean);

  const CODE = 'code,pre,[class*=mono]';
  const sizes = new Set();
  const compare = (what, items) => {
    const got = items.map((e) => [clean(e.innerText ?? e.textContent).slice(0, 24), sizeOf(e)]).filter(([, s]) => s);
    const bySize = new Map();
    for (const [t, s] of got) if (!bySize.has(s)) bySize.set(s, t);
    if (bySize.size > 1) sizes.add(`${what}: ${[...bySize].map(([s, t]) => `"${t}" ${s}`).join(', ')}`);
  };
  const keys = all('a[href],button').filter((k) => textsIn(k).length);
  for (const row of new Set(keys.map((k) => k.parentElement))) {
    const own = keys.filter((k) => k.parentElement === row);
    const box = own.map((k) => k.getBoundingClientRect());
    const beside = own.filter((_, i) => box.some((b, j) => j !== i && Math.min(b.bottom, box[i].bottom) - Math.max(b.top, box[i].top) > 8));
    const filled = (k) => !/^(transparent|rgba\(.*, 0\))$/.test(getComputedStyle(k).backgroundColor);
    for (const kind of [true, false])
      compare(
        'keys in one row',
        beside.filter((k) => filled(k) === kind),
      );
  }
  for (const table of all('table')) {
    const rows = [...table.querySelectorAll('tbody tr')].filter((r) => seen(r) && ![...r.cells].some((c) => c.colSpan > 1));
    for (let i = 0; i < (rows[0]?.cells.length ?? 0); i++) {
      const name = clean(table.querySelectorAll('thead th')[i]?.textContent) || String(i + 1);
      compare(
        `column ${name}`,
        rows
          .map((r) => r.cells[i])
          .filter((c) => c && seen(c) && !textsIn(c)[0]?.parentElement.closest(`a,button,.state,.app-state,${CODE}`)),
      );
    }
  }
  for (const strip of all('.app-figs,.figs')) {
    const cells = [...strip.children].filter(seen);
    for (const at of [0, 1])
      compare(
        at ? 'figures in one strip' : 'names in one strip',
        cells.map((c) => c.children[at]).filter((c) => c && seen(c)),
      );
  }

  const MONTH = '(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)';
  const LONG = '(?:January|February|March|April|June|July|August|September|October|November|December)';
  const STYLES = [
    ['9 Dec', `\\b\\d{1,2} ${MONTH}\\b`],
    ['9 December', `\\b\\d{1,2} ${LONG}\\b`],
    ['Dec 9', `\\b${MONTH} \\d{1,2}\\b(?!:)`],
    ['December 9', `\\b${LONG} \\d{1,2}\\b(?!:)`],
    ['12/9/26', '\\b\\d{1,2}/\\d{1,2}/\\d{2,4}\\b'],
    ['2026-12-09', '\\b20\\d{2}-\\d{2}-\\d{2}[T ]\\d{2}:'],
  ];
  const dates = [];
  const blocks = [...new Set(textsIn(scope).map((n) => n.parentElement))].filter((e) => !e.closest(`input,textarea,${CODE}`));
  for (const [style, re] of STYLES) {
    const hit = blocks.map((e) => clean(e.textContent).match(new RegExp(`${re}.{0,12}`))).find(Boolean);
    if (hit) dates.push({ style, example: hit[0] });
  }
  return { headings, sizes: [...sizes], dates };
}

export function drawnFindings({ sizes, dates }) {
  return { sizes, dates: dates.length > 1 ? [`${dates.length} date styles on one page: ${dates.map((d) => d.style).join(' and ')}`] : [] };
}
