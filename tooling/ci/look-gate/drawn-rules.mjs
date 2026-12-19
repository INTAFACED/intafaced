export function readHeadings({ root = 'main' } = {}) {
  const scope = document.querySelector(root);
  if (!scope) return [];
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
  return [...new Set([...heads.map(title), ...bare.map(bareName)])].filter(Boolean);
}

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

  const isTabular = (tok) =>
    /^[+\-−]?\p{Sc}?\d[\d.,:]*%?$/u.test(tok) ||
    /^[A-Z0-9]{2,10}(?:[-/:][A-Z0-9]{2,10})?$/.test(tok) ||
    /^0x[0-9a-fA-F]{6,}$/.test(tok) ||
    /^(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec|UTC|WITA|AM|PM)$/i.test(tok);
  const proseWordsOf = (str) =>
    clean(str)
      .split(/\s+/)
      .filter((tok) => tok && /[a-z]{2,}/i.test(tok) && !isTabular(tok)).length;

  const missingLogos = [];
  for (const el of all('[data-fallback="lettered"]')) {
    const asset = el.getAttribute('data-asset') || clean(el.textContent).slice(0, 12);
    missingLogos.push(`lettered logo fallback (${asset || 'unknown'})`);
  }
  for (const img of all('img')) {
    if (img.complete && img.naturalWidth === 0) missingLogos.push(`broken image (${img.getAttribute('src') || 'img'})`);
  }

  const rowPills = [];
  for (const row of all('.app-row, .app-rows > li, tbody tr, [role="listitem"]')) {
    for (const pill of all('span, div, small', row)) {
      if (pill.closest('button, a, input, select, .app-coin, .app-avatar, .app-spark, svg')) continue;
      if (pill.querySelector('button, a, input, img, svg')) continue;
      const txt = clean(pill.textContent);
      if (!txt || txt.length > 28) continue;
      const r = pill.getBoundingClientRect();
      if (r.height < 14 || r.height > 30 || r.width < 20) continue;
      const s = getComputedStyle(pill);
      const bordered = parseFloat(s.borderTopWidth) > 0 && !/rgba?\(0,\s*0,\s*0,\s*0\)|transparent/.test(s.borderTopColor);
      const filled = !/^(transparent|rgba\(0,\s*0,\s*0,\s*0\))$/.test(s.backgroundColor);
      const rounded = parseFloat(s.borderTopLeftRadius) >= 6;
      if (
        rounded &&
        (bordered || filled) &&
        (pill.matches('.app-tag, .lt-tag, .badge, [class*="pill"], [class*="badge"], [class*="tag"]') || bordered)
      ) {
        rowPills.push(`row status pill "${txt}"`);
        break;
      }
    }
  }

  const proseWalls = [];
  for (const p of all('p, dd, .app-lede, .app-note, .app-sub')) {
    if (p.closest('table, pre, code, [role="alert"]')) continue;
    const n = proseWordsOf(p.textContent);
    if (n > 24) proseWalls.push(`${n} prose words in "${clean(p.textContent).slice(0, 40)}…"`);
  }

  let foldProse = 0;
  if (innerWidth <= 430) {
    const seenEl = new Set();
    for (const t of textsIn(scope)) {
      const el = t.parentElement;
      if (!el || seenEl.has(el) || el.closest('nav, header, footer, code, pre, [data-slot="money"], .app-num')) continue;
      seenEl.add(el);
      const r = el.getBoundingClientRect();
      if (r.top < innerHeight && r.bottom > 0) foldProse += proseWordsOf(el.textContent);
    }
  }

  return {
    headings,
    sizes: [...sizes],
    dates,
    missingLogos: [...new Set(missingLogos)].slice(0, 12),
    rowPills: [...new Set(rowPills)].slice(0, 12),
    proseWalls: [...new Set(proseWalls)].slice(0, 12),
    foldProse,
  };
}

export function drawnFindings({ sizes, dates }) {
  return { sizes, dates: dates.length > 1 ? [`${dates.length} date styles on one page: ${dates.map((d) => d.style).join(' and ')}`] : [] };
}

const CANONICAL_DATE_STYLE = '9 Dec';
const NON_CANONICAL_DATE_STYLES = new Set(['Dec 9', 'December 9', '12/9/26', '2026-12-09']);

export function crossRouteDateFindings(rows) {
  const byViewport = new Map();
  for (const r of rows) {
    const dates = r?.drawn?.dates;
    if (!dates?.length) continue;
    const vp = r.viewport ?? 'computer';
    if (!byViewport.has(vp)) byViewport.set(vp, []);
    byViewport.get(vp).push(r);
  }
  const out = [];
  for (const [viewport, group] of byViewport) {
    const styles = new Set();
    for (const r of group) for (const d of r.drawn.dates) styles.add(d.style);
    const hasConflict = styles.size > 1;
    for (const r of group) {
      const items = [];
      for (const d of r.drawn.dates) {
        if (NON_CANONICAL_DATE_STYLES.has(d.style) || (hasConflict && d.style !== CANONICAL_DATE_STYLE))
          items.push(`date style "${d.style}" conflicts across APP routes (standard is "${CANONICAL_DATE_STYLE}")`);
      }
      if (items.length) out.push({ target: r.target, viewport, items: [...new Set(items)] });
    }
  }
  return out;
}

export function applyCrossRouteDates(rows) {
  const hits = crossRouteDateFindings(rows);
  if (!hits.length) return rows;
  const byKey = new Map(hits.map((h) => [`${h.target}|${h.viewport}`, h.items]));
  for (const r of rows) {
    const items = byKey.get(`${r.target}|${r.viewport ?? 'computer'}`);
    if (!items?.length) continue;
    r.findings ??= {};
    r.findings['dates-cross-route'] = [...new Set([...(r.findings['dates-cross-route'] ?? []), ...items])];
  }
  return rows;
}

const ARTICLE_ROUTE = /^\/(?:helpdetail|terms|privacy|rulebook|developers|notice|about-us|partner|kit)(?:\/|$)/;

export function antiSlopFindings(drawn, { route = '', viewport = 'computer' } = {}) {
  const out = {};
  if (!route.startsWith('/kit') && drawn?.missingLogos?.length) out.logos = drawn.missingLogos;
  if (drawn?.rowPills?.length) out['row-pills'] = drawn.rowPills;
  if (!ARTICLE_ROUTE.test(route)) {
    if (drawn?.proseWalls?.length) out['prose-wall'] = drawn.proseWalls;
    if (viewport === 'phone' && (drawn?.foldProse ?? 0) > 65)
      out['fold-prose'] = [`${drawn.foldProse} prose words above the fold on phone (ceiling 65)`];
  }
  return out;
}
