/**
 * ONE DESIGN SYSTEM (#13834): whether a Customer route is drawn wholly from the desk's kit, read from the rendered page.
 * The look gate (look-gate.mjs) runs it on every Customer route at the phone (390x844) and the computer (1440x900), so
 * one report says, for the whole app, which routes are still off the kit, kind by kind:
 *   kit-wrapper  the route renders its room in the older wrapper (`app/LegacyRoom.tsx`: `.legacy-room`, or `.if-business` for Pay);
 *   kit-token    a style that reaches the room reads an old token name (OLD_NAMES, the list of #13342: `--color-*`,
 *                `--font-sans`, `--text-14/15/18`, `--spacing-*`, and the `--if-*` names for colour, text size, line
 *                height, font and radius; the `--if-space-*` steps and the motion names stay);
 *   kit-control  a raw browser control: a button, input, select or text box that is not a kit part (the rendered side of
 *                `garden/no-raw-control` and `apps/customer/kit-ceilings.json`);
 *   kit-scale    a font, type size, row height, corner radius, duration or easing outside the desk's set: the values the
 *                page's own desk tokens (DESK_SET) take anywhere on the page.
 * The room is the page's `main`; the shell around it is the same on every route. An element that is a kit part (a
 * `lit-*` or `lt-*` class on it or on its parent) is the kit's, judged by its own gallery, not here.
 * Each finding names a kind of fault, never an element, so it keeps its identity between a pull request's base and head
 * (policy.mjs newFindings): a route that passed and now fails a kind blocks the pull request that did it (look-pr.yml);
 * an example element for each finding goes in the row's notes.
 */

/** The old token names (#13342), as a regular expression's source. */
const OLD_NAMES =
  '--(?:color-[a-z0-9-]+|font-sans|text-1[458]|spacing-[a-z0-9-]+|if-(?:text|leading|font|r)-[a-z0-9-]+|if-(?:accent-text|alloc-[0-9]+|base|bg|down|down-bg|down-hover|down-text|error|error-text|fg|fg-2|fg-3|fg-disabled|field|focus|grid|hover|lime|lime-hover|lime-press|lime-soft|line|line-popup|line-strong|line-stronger|ma-[0-9]+|menu|on-down|on-lime|on-up|overlay-disabled|overlay-hover|overlay-press|panel|pill-active|popover|raised|scrim|tooltip|up|up-bg|up-bg-soft|up-hover|up-text|vol-down|vol-up|warn|warn-text))(?![a-z0-9-])';

/** The desk's set: the custom properties whose values each kind may take. */
const DESK_SET = {
  font: '^--lit-font-',
  size: '^--lit-type-[a-z]+-size$',
  row: '^--(?:lit-row-h|lit-table-head-h|if-row-h|if-book-row-h|if-table-row-h(?:-dense)?|if-table-head-h(?:-dense)?)$',
  radius: '^--lit-radius-',
  duration: '^--(?:lit-t-[a-z]+|if-dur-[0-9]+|if-t-[a-z]+)$',
  easing: '^--(?:lit-ease(?:-[a-z]+)?|if-ease(?:-[a-z]+)?)$',
};

/**
 * A kit part's class around the browser's own control (a field, a choice, a date, an amount, a key), or on it: a chart's
 * mark drawn as a button (ChartMark) and a folding section's head (Disclosure) are the kit's own buttons (#13976).
 */
const KIT_CONTROL_WRAPPER =
  '^(?:lit|lt)-[a-z-]*(?:field|choice|radio|date|amount|search|select|chip|segment|tab|switch|check|pick|sort|star|stepper|toggle|input|key|button|tip|legal|chart-mark|disclosure-head)';

/** The config measureKit takes. */
export const KIT_CONFIG = { oldNames: OLD_NAMES, deskSet: DESK_SET, controlWrapper: KIT_CONTROL_WRAPPER };

/**
 * Runs in the page (page.evaluate, with KIT_CONFIG). What the room draws off the kit, kind by kind: each a map from the
 * finding's words to one element that shows it.
 */
export function measureKit({ oldNames, deskSet, controlWrapper }) {
  const room = document.querySelector('main') ?? document.body;
  const old = new RegExp(oldNames, 'g');
  const kitClass = (el) => !!el?.classList && [...el.classList].some((c) => /^(?:lit|lt)-/.test(c));
  const isKit = (el) => kitClass(el) || kitClass(el.parentElement);
  const name = (el) => {
    const id = el.getAttribute('data-testid');
    const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/)[0] : '';
    return el.tagName.toLowerCase() + (id ? '[data-testid=' + id + ']' : cls ? '.' + cls : '');
  };
  const shown = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return false;
    return el.checkVisibility ? el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) : true;
  };
  const out = { wrapper: {}, token: {}, control: {}, scale: {} };
  const put = (kind, words, el) => {
    if (!(words in out[kind])) out[kind][words] = name(el);
  };

  // The older wrapper.
  const legacy = room.querySelector('.legacy-room, .if-business');
  if (legacy) put('wrapper', 'renders in the older wrapper (app/LegacyRoom.tsx, .legacy-room)', legacy);

  // Every style rule that applies now, with the selector it matches by (a nested rule's written out whole).
  const rules = [];
  const fullSelector = (r) => {
    const parent = r.parentRule && r.parentRule.selectorText !== undefined ? fullSelector(r.parentRule) : null;
    if (!parent) return r.selectorText;
    return r.selectorText.includes('&') ? r.selectorText.replaceAll('&', ':is(' + parent + ')') : ':is(' + parent + ') ' + r.selectorText;
  };
  const walk = (list) => {
    for (const r of list) {
      if (r.media && r.media.mediaText && !matchMedia(r.media.mediaText).matches) continue;
      if (typeof CSSSupportsRule !== 'undefined' && r instanceof CSSSupportsRule && !CSS.supports(r.conditionText)) continue;
      if (r.selectorText !== undefined) rules.push(r);
      if (r.cssRules?.length) walk(r.cssRules);
    }
  };
  for (const sheet of document.styleSheets) {
    if (sheet.disabled) continue;
    try {
      walk(sheet.cssRules);
    } catch {
      // a sheet the page may not read (another origin): none of the room's own rules is there
    }
  }
  const inRoom = (sel) => {
    try {
      return [...room.querySelectorAll(sel)];
    } catch {
      return [];
    }
  };
  // Its declarations as written (a shorthand keeps its var(), which its longhands read as empty while it is pending),
  // less each custom property's definition: a scope mapping one name onto another reads nothing until a style uses it.
  const declarations = (cssText) => String(cssText || '').replace(/(^|;)\s*--[\w-]+\s*:[^;]*/g, '$1');

  // Old token names, in a rule that reaches a shown element of the room, or in a style attribute.
  for (const r of rules) {
    const names = declarations(r.style.cssText).match(old);
    if (!names) continue;
    const el = inRoom(fullSelector(r)).find((e) => !isKit(e) && shown(e));
    if (el) for (const n of new Set(names)) put('token', 'reads ' + n, el);
  }
  for (const el of room.querySelectorAll('[style]')) {
    const names = declarations(el.getAttribute('style')).match(old);
    if (names && !isKit(el)) for (const n of new Set(names)) put('token', 'reads ' + n, el);
  }

  // Raw browser controls: a control a kit part does not hold (a visually hidden one counts when its label is shown).
  const wrapper = new RegExp(controlWrapper);
  const wrapped = (el) => {
    for (let a = el, i = 0; a && a !== room && i < 4; a = a.parentElement, i++)
      if (a.classList && [...a.classList].some((c) => wrapper.test(c))) return true;
    return false;
  };
  for (const el of room.querySelectorAll('button, input:not([type="hidden"]), select, textarea')) {
    if (wrapped(el) || el.hasAttribute('data-slot')) continue;
    if (!shown(el) && !(el.labels && [...el.labels].some(shown))) continue;
    const tag = el.tagName.toLowerCase();
    put('control', 'raw <' + tag + (tag === 'input' ? ' type=' + (el.getAttribute('type') || 'text') : '') + '>', el);
  }

  // The desk's set: every value its tokens take on the page, resolved in a probe in the room.
  const want = Object.fromEntries(Object.entries(deskSet).map(([k, v]) => [k, new RegExp(v)]));
  const props = new Map();
  for (const r of rules)
    for (let i = 0; i < r.style.length; i++) {
      const p = r.style.item(i);
      const kind = p.startsWith('--') ? Object.keys(want).find((k) => want[k].test(p)) : null;
      if (kind) props.set(p, kind);
    }
  const scopes = [document.documentElement, ...room.querySelectorAll('*')].map((s) => getComputedStyle(s));
  const raw = Object.fromEntries(Object.keys(want).map((k) => [k, new Set()]));
  for (const [p, kind] of props)
    for (const s of scopes) {
      const v = s.getPropertyValue(p).trim();
      if (v) raw[kind].add(v);
    }
  const probe = document.createElement('div');
  probe.setAttribute('aria-hidden', 'true');
  probe.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;inset-block-start:0;inset-inline-start:0;width:10rem';
  room.appendChild(probe);
  const resolve = (prop, value, read) => {
    probe.style.removeProperty(prop);
    probe.style.setProperty(prop, value);
    return read(getComputedStyle(probe));
  };
  const px = (s) => parseFloat(s);
  const family = (s) =>
    String(s || '')
      .split(',')[0]
      .trim()
      .replace(/^['"]|['"]$/g, '')
      .toLowerCase();
  const set = {
    font: new Set([...raw.font].map(family)),
    size: [...raw.size].map((v) => resolve('font-size', v, (c) => px(c.fontSize))).filter(Number.isFinite),
    row: [...raw.row].map((v) => resolve('height', v, (c) => px(c.height))).filter(Number.isFinite),
    radius: [...raw.radius]
      .map((v) => resolve('border-start-start-radius', v, (c) => px(c.borderStartStartRadius)))
      .filter(Number.isFinite),
    duration: new Set([...raw.duration].map((v) => resolve('transition-duration', v, (c) => c.transitionDuration))),
    easing: new Set([...raw.easing].map((v) => resolve('transition-timing-function', v, (c) => c.transitionTimingFunction))),
  };
  probe.remove();
  const near = (list, v, by) => list.some((x) => Math.abs(x - v) <= by);
  const round = (v) => Math.round(v * 100) / 100;
  const list = (s) => s.split(/,(?![^(]*\))/).map((x) => x.trim());

  for (const el of room.querySelectorAll('*')) {
    if (el.closest('svg') || isKit(el) || !shown(el)) continue;
    const c = getComputedStyle(el);
    if ([...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim())) {
      const f = family(c.fontFamily);
      if (set.font.size && !set.font.has(f)) put('scale', 'font ' + f, el);
      const s = px(c.fontSize);
      // Text at size 0 is never drawn (a gap trick or a hidden label): no size to judge.
      if (s > 0 && set.size.length && !near(set.size, s, 0.25)) put('scale', 'type size ' + round(s) + 'px', el);
    }
    const r = el.getBoundingClientRect();
    const half = Math.min(r.width, r.height) / 2;
    for (const corner of ['borderStartStartRadius', 'borderStartEndRadius', 'borderEndStartRadius', 'borderEndEndRadius']) {
      const v = c[corner].split(' ')[0];
      if (!v || parseFloat(v) === 0 || !set.radius.length) continue;
      const ok = v.endsWith('%') ? parseFloat(v) >= 50 : near(set.radius, px(v), 0.5) || px(v) >= half - 0.5;
      if (!ok) put('scale', 'radius ' + v, el);
    }
    const moving = list(c.transitionDuration).filter((d) => parseFloat(d) !== 0);
    if (c.animationName !== 'none') moving.push(...list(c.animationDuration).filter((d) => parseFloat(d) !== 0));
    for (const d of moving) if (set.duration.size && !set.duration.has(d)) put('scale', 'duration ' + d, el);
    if (list(c.transitionDuration).some((d) => parseFloat(d) !== 0))
      for (const e of list(c.transitionTimingFunction)) if (set.easing.size && !set.easing.has(e)) put('scale', 'easing ' + e, el);
  }
  // A row of one line: a table's or a list's row is the desk's row height (a taller one holds more than a line).
  for (const el of room.querySelectorAll('tr, [role="row"]')) {
    if (!shown(el) || !set.row.length) continue;
    const table = el.closest('table, [role="table"], [role="grid"], [role="treegrid"]');
    if (isKit(el) || (table && kitClass(table))) continue;
    const h = el.getBoundingClientRect().height;
    // A row that draws nothing (a spacer, a virtual list's filler: no words, picture or control) is no row a person reads.
    if (!el.innerText?.trim() && !el.querySelector('img, svg, canvas, picture, input, button, select, textarea')) continue;
    if (h < 2 * Math.min(...set.row) && !near(set.row, h, 1)) put('scale', 'row height ' + round(h) + 'px', el);
  }
  return out;
}

/** The kinds a row's findings take, in the order the report lists them. */
const KIT_KINDS = { wrapper: 'kit-wrapper', token: 'kit-token', control: 'kit-control', scale: 'kit-scale' };

/**
 * measureKit's maps as a row's findings (`{ 'kit-token': ['reads --if-text-sm'] }`, sorted), and one note naming an
 * example element for each.
 */
export function judgeKit(m) {
  const findings = {};
  const examples = [];
  for (const [k, kind] of Object.entries(KIT_KINDS)) {
    const words = Object.keys(m?.[k] ?? {}).sort();
    if (!words.length) continue;
    findings[kind] = words;
    for (const w of words) examples.push(w + ' at ' + m[k][w]);
  }
  const note = examples.length ? 'off the kit: ' + examples.slice(0, 12).join('; ') + (examples.length > 12 ? '; …' : '') : '';
  return { findings, note };
}

/**
 * Every Customer route still off the kit in a run's rows, with the kinds it fails at any viewport, sorted by route. A
 * route whose every row is clean is on the kit.
 */
export function offKit(rows) {
  const kinds = Object.values(KIT_KINDS);
  const byRoute = new Map();
  for (const r of rows) {
    if (!r.customer) continue;
    if (!byRoute.has(r.target)) byRoute.set(r.target, new Set());
    for (const k of kinds) if (r.findings?.[k]?.length) byRoute.get(r.target).add(k);
  }
  return [...byRoute]
    .filter(([, s]) => s.size)
    .map(([route, s]) => ({ route, kinds: kinds.filter((k) => s.has(k)) }))
    .sort((a, b) => a.route.localeCompare(b.route));
}

/** The report's section: every Customer page still off the kit, of how many. */
export function offKitSection(rows) {
  const pages = new Set(rows.filter((r) => r.customer).map((r) => r.target));
  if (!pages.size) return [];
  const off = offKit(rows);
  return [
    `## Off the kit (#13834): ${off.length} of ${pages.size} Customer pages`,
    '',
    ...off.map((o) => `- ${o.route}: ${o.kinds.join(', ')}`),
    '',
  ];
}
