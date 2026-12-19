const OLD_NAMES =
  '--(?:color-[a-z0-9-]+|font-sans|text-1[458]|spacing-[a-z0-9-]+|if-(?:text|leading|font|r)-[a-z0-9-]+|if-(?:accent-text|alloc-[0-9]+|base|bg|down|down-bg|down-hover|down-text|error|error-text|fg|fg-2|fg-3|fg-disabled|field|focus|grid|hover|lime|lime-hover|lime-press|lime-soft|line|line-popup|line-strong|line-stronger|ma-[0-9]+|menu|on-down|on-lime|on-up|overlay-disabled|overlay-hover|overlay-press|panel|pill-active|popover|raised|scrim|tooltip|up|up-bg|up-bg-soft|up-hover|up-text|vol-down|vol-up|warn|warn-text))(?![a-z0-9-])';

const DESK_SET = {
  font: '^--lit-font-',
  size: '^--(?:lit-type-[a-z]+-size|ds-t-sheet)$',
  line: '^--ds-h-(?:book|tape|columns|mid|check)$',
  row: '^--(?:lit-row-h|lit-table-head-h|if-row-h|if-book-row-h|if-table-row-h(?:-dense)?|if-table-head-h(?:-dense)?)$',
  radius: '^--(?:lit-radius-|ds-r-)',
  duration: '^--(?:lit-t-[a-z]+|if-dur-[0-9]+|if-t-[a-z]+)$',
  easing: '^--(?:lit-ease(?:-[a-z]+)?|if-ease(?:-[a-z]+)?)$',
};

const APP_OLD_NAMES =
  '--(?:lit-[a-z0-9-]+|color-[a-z0-9-]+|font-sans|text-1[458]|spacing-[a-z0-9-]+|if-(?:text|leading|font|r)-[a-z0-9-]+|if-(?:accent-text|alloc-[0-9]+|base|bg|down|down-bg|down-hover|down-text|error|error-text|fg|fg-2|fg-3|fg-disabled|field|focus|grid|hover|lime|lime-hover|lime-press|lime-soft|line|line-popup|line-strong|line-stronger|ma-[0-9]+|menu|on-down|on-lime|on-up|overlay-disabled|overlay-hover|overlay-press|panel|pill-active|popover|raised|scrim|tooltip|up|up-bg|up-bg-soft|up-hover|up-text|vol-down|vol-up|warn|warn-text))(?![a-z0-9-])';

const APP_SET = {
  font: '^--app-font-',
  size: '^--app-t-[a-z0-9-]+$',
  radius: '^--app-r-',
  duration: '^--app-m-[a-z0-9-]+$',
  easing: '^--app-ease(?:-[a-z0-9-]+)?$',
  hit: '^--app-hit$',
};

const KIT_CONTROL_WRAPPER =
  '^(?:lit|lt)-[a-z-]*(?:field|choice|radio|date|amount|search|select|chip|segment|tab|switch|check|pick|sort|star|stepper|toggle|input|key|button|tip|legal|chart-mark|disclosure-head)';

const APP_CONTROL_WRAPPER =
  '^(?:app|ti)-(?:[a-z0-9-]*(?:key|btn|button|field|chip|pill|switch|tick|choice|pick|search|link|door|file|seg|pad|selbox|code6|tab|toggle|check|radio|select|input|ctrl|control|trigger|close|dismiss|stepper|slider|range|amount|copy|cmd|action|act(?:$|link|--))|bento__tile|[a-z0-9-]+--press|row__press|dock__item|nav__item|tabbar__item|topbar__item)';

const APP_SYSTEM = '[data-system="app"]';

export const KIT_CONFIG = {
  oldNames: OLD_NAMES,
  appOldNames: APP_OLD_NAMES,
  deskSet: DESK_SET,
  appSet: APP_SET,
  controlWrapper: KIT_CONTROL_WRAPPER,
  appControlWrapper: APP_CONTROL_WRAPPER,
  appSystem: APP_SYSTEM,
};

export function measureKit({
  oldNames,
  appOldNames = APP_OLD_NAMES,
  deskSet,
  appSet = APP_SET,
  controlWrapper,
  appControlWrapper = APP_CONTROL_WRAPPER,
  appSystem,
}) {
  const room = document.querySelector('main') ?? document.body;
  const old = new RegExp(oldNames, 'g');
  const appOld = new RegExp(appOldNames, 'g');
  const kitClass = (el) => !!el?.classList && [...el.classList].some((c) => /^(?:lit|lt)-/.test(c));
  const wrapper = new RegExp(controlWrapper);
  const appWrapper = new RegExp(appControlWrapper);
  const isApp = (el) => !!appSystem && !!el.closest?.(appSystem) && !el.closest?.('.ds, .desk-room, .pd-room');
  const isKit = (el) => kitClass(el) || kitClass(el.parentElement);
  const isAppPart = (el) => isApp(el) && !el.hasAttribute('style') && !!el?.classList && [...el.classList].some((c) => appWrapper.test(c));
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

  const legacy = room.querySelector('.legacy-room, .if-business');
  if (legacy) put('wrapper', 'renders in the older wrapper (app/LegacyRoom.tsx, .legacy-room)', legacy);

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
    } catch {}
  }
  const inRoom = (sel) => {
    try {
      return [...room.querySelectorAll(sel)];
    } catch {
      return [];
    }
  };
  const declarations = (cssText) => String(cssText || '').replace(/(^|;)\s*--[\w-]+\s*:[^;]*/g, '$1');

  for (const r of rules) {
    const cssText = declarations(r.style.cssText);
    const deskNames = cssText.match(old);
    const appNames = cssText.match(appOld);
    if (!deskNames && !appNames) continue;
    const matched = inRoom(fullSelector(r)).filter((e) => !isKit(e) && shown(e));
    if (deskNames) {
      const el = matched.find((e) => !isApp(e));
      if (el) for (const n of new Set(deskNames)) put('token', 'reads ' + n, el);
    }
    if (appNames) {
      const el = matched.find((e) => isApp(e));
      if (el) for (const n of new Set(appNames)) put('token', 'reads ' + n, el);
    }
  }
  for (const el of room.querySelectorAll('[style]')) {
    if (isKit(el) || !shown(el)) continue;
    const re = isApp(el) ? appOld : old;
    const names = declarations(el.getAttribute('style')).match(re);
    if (names) for (const n of new Set(names)) put('token', 'reads ' + n, el);
  }

  const wrapped = (el) => {
    if (isApp(el) && el.classList?.contains('app-row')) return true;
    const re = isApp(el) ? appWrapper : wrapper;
    for (let a = el, i = 0; a && a !== room && i < 4; a = a.parentElement, i++)
      if (a.classList && [...a.classList].some((c) => re.test(c))) return true;
    return false;
  };
  for (const el of room.querySelectorAll('button, input:not([type="hidden"]), select, textarea')) {
    if (wrapped(el) || el.hasAttribute('data-slot')) continue;
    if (!shown(el) && !(el.labels && [...el.labels].some(shown))) continue;
    const tag = el.tagName.toLowerCase();
    put('control', 'raw <' + tag + (tag === 'input' ? ' type=' + (el.getAttribute('type') || 'text') : '') + '>', el);
  }

  const collectSet = (spec) => {
    const want = Object.fromEntries(Object.entries(spec).map(([k, v]) => [k, new RegExp(v)]));
    const props = new Map();
    for (const r of rules)
      for (let i = 0; i < r.style.length; i++) {
        const p = r.style.item(i);
        const kind = p.startsWith('--') ? Object.keys(want).find((k) => want[k].test(p)) : null;
        if (kind) props.set(p, kind);
      }
    const scopes = [document.documentElement, room, ...room.querySelectorAll('*')].map((s) => getComputedStyle(s));
    const raw = Object.fromEntries(Object.keys(want).map((k) => [k, new Set()]));
    for (const [p, kind] of props)
      for (const s of scopes) {
        const v = s.getPropertyValue(p).trim();
        if (v) raw[kind].add(v);
      }
    return raw;
  };
  const deskRaw = collectSet(deskSet);
  const appRaw = collectSet(appSet);
  const probe = document.createElement('div');
  probe.setAttribute('aria-hidden', 'true');
  probe.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;inset-block-start:0;inset-inline-start:0;width:10rem';
  room.appendChild(probe);
  const resolve = (prop, value, read) => {
    probe.style.removeProperty(prop);
    probe.style.setProperty(prop, value);
    const got = read(getComputedStyle(probe));
    probe.style.removeProperty(prop);
    return got;
  };
  const px = (s) => parseFloat(s);
  const family = (s) =>
    String(s || '')
      .split(',')[0]
      .trim()
      .replace(/^['"]|['"]$/g, '')
      .toLowerCase();
  const buildSet = (raw) => ({
    font: new Set([...(raw.font ?? [])].map(family)),
    size: [...(raw.size ?? [])].map((v) => resolve('font-size', v, (c) => px(c.fontSize))).filter(Number.isFinite),
    row: [...(raw.row ?? [])].map((v) => resolve('height', v, (c) => px(c.height))).filter(Number.isFinite),
    line: [...(raw.line ?? [])].map((v) => resolve('height', v, (c) => px(c.height))).filter(Number.isFinite),
    radius: [...(raw.radius ?? [])]
      .map((v) => resolve('border-start-start-radius', v, (c) => px(c.borderStartStartRadius)))
      .filter(Number.isFinite),
    duration: new Set([...(raw.duration ?? [])].map((v) => resolve('transition-duration', v, (c) => c.transitionDuration))),
    easing: new Set([...(raw.easing ?? [])].map((v) => resolve('transition-timing-function', v, (c) => c.transitionTimingFunction))),
    hit: [...(raw.hit ?? [])].map((v) => resolve('height', v, (c) => px(c.height))).filter(Number.isFinite),
  });
  const set = buildSet(deskRaw);
  const appScale = buildSet(appRaw);
  probe.remove();
  const near = (list, v, by) => list.some((x) => Math.abs(x - v) <= by);
  const round = (v) => Math.round(v * 100) / 100;
  const list = (s) => s.split(/,(?![^(]*\))/).map((x) => x.trim());

  for (const el of room.querySelectorAll('*')) {
    if (el.closest('svg') || isKit(el) || isAppPart(el) || !shown(el)) continue;
    const active = isApp(el) ? appScale : set;
    const c = getComputedStyle(el);
    if ([...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim())) {
      const f = family(c.fontFamily);
      if (active.font.size && !active.font.has(f)) put('scale', 'font ' + f, el);
      const s = px(c.fontSize);
      if (s > 0 && active.size.length && !near(active.size, s, 0.25)) put('scale', 'type size ' + round(s) + 'px', el);
    }
    const r = el.getBoundingClientRect();
    const half = Math.min(r.width, r.height) / 2;
    for (const corner of ['borderStartStartRadius', 'borderStartEndRadius', 'borderEndStartRadius', 'borderEndEndRadius']) {
      const v = c[corner].split(' ')[0];
      if (!v || parseFloat(v) === 0 || !active.radius.length) continue;
      const ok = v.endsWith('%') ? parseFloat(v) >= 50 : near(active.radius, px(v), 0.5) || px(v) >= half - 0.5;
      if (!ok) put('scale', 'radius ' + v, el);
    }
    const moving = list(c.transitionDuration).filter((d) => parseFloat(d) !== 0);
    if (c.animationName !== 'none') moving.push(...list(c.animationDuration).filter((d) => parseFloat(d) !== 0));
    for (const d of moving) if (active.duration.size && !active.duration.has(d)) put('scale', 'duration ' + d, el);
    if (list(c.transitionDuration).some((d) => parseFloat(d) !== 0))
      for (const e of list(c.transitionTimingFunction)) if (active.easing.size && !active.easing.has(e)) put('scale', 'easing ' + e, el);
  }
  if (document.documentElement.dataset.product === 'desk' && set.size.length) {
    const least = Math.min(...set.size);
    for (const el of room.querySelectorAll('*')) {
      if (el.closest('svg, [data-fallback="lettered"]') || !shown(el)) continue;
      if (![...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim())) continue;
      const s = px(getComputedStyle(el).fontSize);
      if (s > 0 && s < least - 0.25) put('scale', 'type size ' + round(s) + 'px, under the least the desk sets', el);
    }
  }
  for (const el of room.querySelectorAll('tr, [role="row"]')) {
    if (!shown(el) || isApp(el) || !set.row.length) continue;
    const table = el.closest('table, [role="table"], [role="grid"], [role="treegrid"]');
    if (isKit(el) || (table && kitClass(table))) continue;
    const h = el.getBoundingClientRect().height;
    if (!el.innerText?.trim() && !el.querySelector('img, svg, canvas, picture, input, button, select, textarea')) continue;
    if (h < 2 * Math.min(...set.row) && !near([...set.row, ...set.line], h, 1)) put('scale', 'row height ' + round(h) + 'px', el);
  }
  if (window.innerWidth <= 430 && appScale.hit.length) {
    const hitMin = Math.min(...appScale.hit);
    const inText = (el) =>
      el.tagName === 'A' &&
      !!el.parentElement &&
      [...el.parentElement.childNodes].some((n) => n !== el && n.nodeType === Node.TEXT_NODE && n.textContent.trim());
    const hitBox = (el) => {
      const r = el.getBoundingClientRect();
      let w = r.width;
      let h = r.height;
      for (const pseudo of ['::after', '::before']) {
        const ps = getComputedStyle(el, pseudo);
        if (!ps.content || ps.content === 'none') continue;
        const pw = parseFloat(ps.width);
        const ph = parseFloat(ps.height);
        if (Number.isFinite(pw) && pw > w) w = pw;
        if (Number.isFinite(ph) && ph > h) h = ph;
      }
      return { w, h };
    };
    for (const el of room.querySelectorAll(
      'button, a[href], input:not([type="hidden"]), select, [role="button"], [role="tab"], [role="switch"], [role="checkbox"]',
    )) {
      if (!isApp(el) || !shown(el) || inText(el)) continue;
      if (el.matches(':disabled, [aria-disabled="true"]')) continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 2 || r.height <= 2) continue;
      const { w, h } = hitBox(el);
      if (w < hitMin - 0.5 || h < hitMin - 0.5)
        put('scale', `tap target ${Math.round(w)}x${Math.round(h)}px (< ${Math.round(hitMin)}px)`, el);
    }
  }
  return out;
}

const KIT_KINDS = { wrapper: 'kit-wrapper', token: 'kit-token', control: 'kit-control', scale: 'kit-scale' };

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
