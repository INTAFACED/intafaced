// What a restless session (restless.mjs) sees on a page, without a model: text that is cut off or lies on other text, a control that something
// covers, words that aren't meant for a person, waits, and whether a press changed anything. Each function runs inside the page and changes
// nothing there. A finding counts only when a second look a moment later sees it again, so a movement in between is no fault.

/** Everything that can be pressed, typed into, dragged or scrolled right now, with the point where a finger would land. */
export function handles() {
  const vw = innerWidth;
  const vh = innerHeight;
  const seen = (el) => {
    if (!el.checkVisibility?.({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true })) return false;
    return !el.closest('[inert]');
  };
  const nameOf = (el) => {
    const label =
      el.getAttribute('aria-label') ||
      (el.getAttribute('aria-labelledby') || '')
        .split(/\s+/)
        .map((id) => (id && document.getElementById(id)?.textContent) || '')
        .join(' ')
        .trim() ||
      (/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) ? el.labels?.[0]?.innerText || el.placeholder || el.name : '') ||
      el.innerText ||
      el.textContent ||
      el.title ||
      '';
    return label.replace(/\s+/g, ' ').trim().slice(0, 90);
  };
  const placeOf = (el) => {
    const at = el.closest('[role="dialog"], dialog, [role="region"][aria-label], section, header, nav, form, aside, main');
    if (!at) return 'page';
    const cls = typeof at.className === 'string' ? at.className.trim().split(/\s+/).slice(0, 2).join('.') : '';
    return `${at.tagName.toLowerCase()}${cls ? `.${cls}` : ''}${
      at.getAttribute('aria-label')
        ? `[${at
            .getAttribute('aria-label')
            .replace(/[\d.,]+/g, '#')
            .slice(0, 40)}]`
        : ''
    }`;
  };
  const list = [];
  const sel =
    'button, a[href], input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="tab"], [role="option"], [role="slider"], [role="menuitem"], [role="switch"], [role="checkbox"], [role="radio"], [tabindex="0"]';
  const dialogs = [...document.querySelectorAll('dialog[open], [role="dialog"], [aria-modal="true"]')].filter(seen);
  const top = dialogs.at(-1) ?? null;
  const bar = document.querySelector('.ph .dock:not(.under)')?.getBoundingClientRect() ?? null;
  for (const el of document.querySelectorAll(sel)) {
    if (!seen(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 3 || r.height < 3 || r.bottom < 2 || r.top > vh - 2 || r.right < 2 || r.left > vw - 2) continue;
    const spots = [
      [0.5, 0.5],
      [0.25, 0.5],
      [0.75, 0.5],
      [0.5, 0.25],
      [0.5, 0.75],
      [0.1, 0.5],
      [0.9, 0.5],
    ].map(([fx, fy]) => [r.left + r.width * fx, r.top + r.height * fy]);
    let at = null;
    for (const [x, y] of spots) {
      if (x < 1 || y < 1 || x > vw - 1 || y > vh - 1) continue;
      // Under the phone's bar the page is black: nobody sees what lies there, and the bar takes the finger.
      if (bar && y > bar.bottom && el.closest('.ph .room')) continue;
      const hit = document.elementFromPoint(x, y);
      const own =
        hit && (hit === el || (el.contains(hit) && hit.closest(sel) === el) || [...(el.labels ?? [])].some((l) => l.contains(hit)));
      if (own) {
        at = [x, y];
        break;
      }
    }
    if (!at) continue;
    const role = el.getAttribute('role') || el.tagName.toLowerCase();
    const type = el.tagName === 'INPUT' ? el.type : '';
    const chosen =
      ['aria-pressed', 'aria-selected', 'aria-current', 'aria-checked'].some((a) => {
        const v = el.getAttribute(a);
        return v !== null && v !== 'false';
      }) || el.classList.contains('ft-chosen');
    const s = getComputedStyle(el);
    list.push({
      name: nameOf(el),
      place: placeOf(el),
      role,
      type,
      x: Math.round(at[0]),
      y: Math.round(at[1]),
      w: Math.round(r.width),
      h: Math.round(r.height),
      off: el.disabled === true || el.getAttribute('aria-disabled') === 'true',
      chosen: chosen || el.checked === true,
      out: el.tagName === 'A' && (el.target === '_blank' || new URL(el.href, location.href).origin !== location.origin),
      same: el.tagName === 'A' && el.href === location.href,
      value: 'value' in el && el.type !== 'password' ? String(el.value).slice(0, 40) : '',
      numeric: el.inputMode === 'decimal' || el.inputMode === 'numeric' || el.type === 'number' || el.type === 'range',
      drag: /grab|resize|move/.test(s.cursor) || role === 'slider',
      inTop: top ? top.contains(el) : false,
    });
  }
  const canvases = [...document.querySelectorAll('canvas, svg')]
    .filter(seen)
    .map((el) => el.getBoundingClientRect())
    .filter((r) => r.width > 200 && r.height > 120 && r.bottom > 40 && r.top < vh - 40)
    .map((r) => ({ x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }));
  return {
    list,
    canvases,
    top: top ? (top.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 700) : null,
    dialogs: dialogs.length,
    phone: document.documentElement.hasAttribute('data-phone'),
  };
}

/** A press that nothing answers leaves this as it was. Figures move by themselves, so no digit is in it. */
export function signature() {
  let h = 5381;
  const mix = (s) => {
    for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  };
  mix(location.href);
  mix(document.title.replace(/[\d.,$%+−-]+/g, ''));
  let n = 0;
  for (const el of document.querySelectorAll('body *')) {
    n += 1;
    if (typeof el.className === 'string') mix(el.className);
    for (const a of el.attributes)
      if (/^(aria-|data-|open$|hidden$|inert$|disabled$|value$)/.test(a.name)) mix(a.name + a.value.replace(/[\d.,]+/g, ''));
    if (el.childElementCount === 0) mix((el.textContent || '').replace(/[\d.,$%+−-]+/g, '').slice(0, 60));
    if (el.scrollTop || el.scrollLeft) mix(`${Math.round(el.scrollTop)}/${Math.round(el.scrollLeft)}`);
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) mix(`${el.value}|${el.checked}`);
  }
  mix(`${n}|${Math.round(scrollY)}|${document.querySelectorAll(':popover-open, :modal').length}`);
  const a = document.activeElement;
  if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) mix(`in ${a.name}${a.getAttribute('aria-label')}`);
  return h;
}

/** One look. `known`: what this session has been told already. */
export function look() {
  const vw = innerWidth;
  const vh = innerHeight;
  const root = document.documentElement;
  const found = [];
  const clean = (t) => t.replace(/\s+/g, ' ').trim();
  const same = (t) =>
    clean(t)
      .replace(/0x[\da-f…]+/gi, '0x#')
      .replace(/[+−-]?\$?\d[\d.,]*[KMB%×x]?/g, '#')
      .slice(0, 70);
  const pathOf = (el) => {
    const parts = [];
    for (let x = el; x && x !== document.body && parts.length < 4; x = x.parentElement) {
      const cls = typeof x.className === 'string' ? x.className.trim().split(/\s+/).filter(Boolean).slice(0, 2).join('.') : '';
      parts.unshift(`${x.tagName.toLowerCase()}${cls ? `.${cls}` : ''}`);
    }
    return parts.join('>');
  };
  const add = (kind, el, words, rect, more) =>
    found.push({
      kind,
      where: el ? pathOf(el) : 'page',
      words: clean(words).slice(0, 160),
      same: same(words),
      rect: rect ? [Math.round(rect.left), Math.round(rect.top), Math.round(rect.width), Math.round(rect.height)] : null,
      ...(more ? { more } : {}),
    });

  const styles = new Map();
  const css = (el) => {
    let s = styles.get(el);
    if (!s) styles.set(el, (s = getComputedStyle(el)));
    return s;
  };
  const solid = new Map();
  /** How much of it can be seen: the opacity of everything it stands in. */
  const ink = (el) => {
    if (!el || el === root) return 1;
    let v = solid.get(el);
    if (v === undefined) solid.set(el, (v = Number(css(el).opacity) * ink(el.parentElement)));
    return v;
  };
  const clips = new Map();
  const box = (r) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
  /** The room its parents leave it, and whether somebody can scroll there. */
  const clipOf = (el) => {
    if (!el || el === document.body || el === root)
      return { left: -1e9, top: -1e9, right: 1e9, bottom: 1e9, sx: false, sy: false, by: null };
    let c = clips.get(el);
    if (c) return c;
    const up = css(el).position === 'fixed' ? clipOf(null) : clipOf(el.parentElement);
    const s = css(el);
    c = up;
    if (s.overflowX !== 'visible' || s.overflowY !== 'visible') {
      const r = box(el.getBoundingClientRect());
      const sx = /auto|scroll/.test(s.overflowX) && el.scrollWidth > el.clientWidth + 1;
      const sy = /auto|scroll/.test(s.overflowY) && el.scrollHeight > el.clientHeight + 1;
      c = {
        left: sx ? Math.max(up.left, r.left) : Math.max(up.left, r.left),
        right: Math.min(up.right, r.right),
        top: Math.max(up.top, r.top),
        bottom: Math.min(up.bottom, r.bottom),
        sx: up.sx || sx,
        sy: up.sy || sy,
        by: el,
      };
    }
    clips.set(el, c);
    return c;
  };
  const shortens = (el) => {
    for (let x = el, i = 0; x && i < 3; x = x.parentElement, i++) {
      const s = css(x);
      if (s.textOverflow === 'ellipsis' || (s.webkitLineClamp && s.webkitLineClamp !== 'none')) return true;
    }
    return false;
  };

  const texts = [];
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const t = node.nodeValue;
    if (!t || !t.trim()) continue;
    const el = node.parentElement;
    if (!el || /^(SCRIPT|STYLE|NOSCRIPT|OPTION|TITLE)$/.test(el.tagName.toUpperCase())) continue;
    if (!el.checkVisibility?.({ visibilityProperty: true, contentVisibilityAuto: true }) || ink(el) < 0.35) continue;
    if (el.closest('[inert]')) continue;
    range.selectNodeContents(node);
    const rects = [...range.getClientRects()].filter((r) => r.width > 1 && r.height > 3);
    if (!rects.length) continue;
    const u = {
      left: Math.min(...rects.map((r) => r.left)),
      top: Math.min(...rects.map((r) => r.top)),
      right: Math.max(...rects.map((r) => r.right)),
      bottom: Math.max(...rects.map((r) => r.bottom)),
    };
    u.width = u.right - u.left;
    u.height = u.bottom - u.top;
    if (u.right < 1 || u.left > vw - 1 || u.bottom < 1 || u.top > vh - 1) continue;
    const c = clipOf(el);
    const inside = Math.min(u.right, c.right) - Math.max(u.left, c.left) > 2 && Math.min(u.bottom, c.bottom) - Math.max(u.top, c.top) > 2;
    if (!inside) continue;
    // Read to somebody who doesn't see: a box of one pixel, or none.
    if (c.right - c.left < 3 || c.bottom - c.top < 3) continue;
    texts.push({ el, t, u, rects, c });
  }

  if (root.scrollWidth > vw + 1) add('wider than the window', null, `the page is ${root.scrollWidth - vw} px wider than the window`, null);

  const money = /[$%]|\d[.,]\d/;
  for (const { el, t, u, c, rects } of texts) {
    const line = rects[0].height;
    const overX = c.sx ? 0 : Math.max(u.right - c.right, c.left - u.left);
    const overY = c.sy ? 0 : Math.max(u.bottom - c.bottom, c.top - u.top);
    const short = overX > 1.5 && shortens(el);
    const whole = () =>
      texts.some((o) => o.el !== el && clean(o.t) === clean(t) && o.u.right - o.c.right < 1.5 && !shortens(o.el)) ||
      (el.title && clean(el.title).includes(clean(t)));
    if (short && money.test(t) && /\d/.test(t) && !whole()) add('a figure is cut short', el, t, u, `${Math.round(overX)} px missing`);
    else if (!short && overX > 3) add('text is cut off', el, t, u, `${Math.round(overX)} px, by ${c.by ? pathOf(c.by) : 'the window'}`);
    else if (!short && overY > line * 0.4 && !shortens(el))
      add('text is cut off', el, t, u, `${Math.round(overY)} px in height, by ${c.by ? pathOf(c.by) : 'the window'}`);
    if (!c.sx && c.by === null && (u.right > vw + 3 || u.left < -3)) add('text leaves the window', el, t, u);
  }

  // Two texts on one spot. What lies between them is looked up from the top: a filled surface hides the lower one, and then nothing is wrong.
  const open = document.createElement('style');
  open.textContent = '*{pointer-events:auto!important}';
  const cells = new Map();
  const pairs = [];
  texts.forEach((a, i) => {
    for (const r of a.rects.slice(0, 6)) {
      for (let gx = Math.floor(r.left / 80); gx <= Math.floor(r.right / 80); gx++)
        for (let gy = Math.floor(r.top / 40); gy <= Math.floor(r.bottom / 40); gy++) {
          const k = gx * 10_000 + gy;
          const there = cells.get(k) ?? [];
          for (const [j, q] of there) {
            if (j === i || texts[j].el === a.el) continue;
            const w = Math.min(r.right, q.right) - Math.max(r.left, q.left);
            const hh = Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top);
            if (w > 4 && hh > Math.min(r.height, q.height) * 0.42 && pairs.length < 60)
              pairs.push([
                i,
                j,
                (Math.max(r.left, q.left) + Math.min(r.right, q.right)) / 2,
                (Math.max(r.top, q.top) + Math.min(r.bottom, q.bottom)) / 2,
              ]);
          }
          there.push([i, r]);
          cells.set(k, there);
        }
    }
  });
  if (pairs.length) {
    document.head.append(open);
    const told = new Set();
    const hides = (el) => {
      // What can't be seen hides nothing: the phone's search keeps a veil over the whole page that is clear while it is closed.
      if (ink(el) < 0.1) return false;
      const s = getComputedStyle(el);
      const alpha = (v) => {
        const m = /rgba?\(([^)]+)\)/.exec(v);
        if (!m) return v && v !== 'transparent' && v !== 'none' ? 1 : 0;
        const p = m[1].split(/[ ,/]+/).filter(Boolean);
        return p.length > 3 ? parseFloat(p[3]) : 1;
      };
      if (el instanceof SVGElement && el.tagName.toLowerCase() !== 'svg' && !/^(text|tspan|g)$/i.test(el.tagName))
        return s.fill !== 'none' && alpha(s.fill) > 0.5;
      for (const p of ['::before', '::after']) {
        const q = getComputedStyle(el, p);
        if (
          q.content !== 'none' &&
          q.position === 'absolute' &&
          parseFloat(q.opacity) > 0.1 &&
          parseFloat(q.width) > el.clientWidth * 0.8 &&
          parseFloat(q.height) > el.clientHeight * 0.8 &&
          (alpha(q.backgroundColor) > 0.55 || (q.backdropFilter && q.backdropFilter !== 'none'))
        )
          return true;
      }
      return (
        alpha(s.backgroundColor) > 0.55 ||
        s.backgroundImage !== 'none' ||
        (s.backdropFilter && s.backdropFilter !== 'none') ||
        /^(CANVAS|IMG|VIDEO)$/.test(el.tagName)
      );
    };
    for (const [i, j, x, y] of pairs) {
      const key = `${Math.min(i, j)}|${Math.max(i, j)}`;
      if (told.has(key) || x < 0 || y < 0 || x > vw || y > vh) continue;
      told.add(key);
      const [a, b] = [texts[i], texts[j]];
      const stack = document.elementsFromPoint(x, y);
      const [ia, ib] = [stack.indexOf(a.el), stack.indexOf(b.el)];
      if (ia < 0 || ib < 0) continue;
      const [hi, lo] = ia < ib ? [ia, ib] : [ib, ia];
      if (a.el.contains(b.el) || b.el.contains(a.el)) {
        // A label and a figure in the same line of the same box may touch; one inside the other never lies on it by accident of layers.
        if (ink(a.el) < 0.5 || ink(b.el) < 0.5) continue;
      }
      if (stack.slice(0, lo).some((el, n) => (n >= hi || n < hi) && el !== stack[lo] && !el.contains(stack[lo]) && hides(el))) continue;
      // A dialog over the page: only what stands in the same one can lie on each other.
      const layer = (el) => el.closest('dialog, [role="dialog"], [popover], [role="tooltip"], [role="status"]');
      if (layer(a.el) !== layer(b.el)) continue;
      add(
        'text on text',
        a.el,
        `"${clean(a.t).slice(0, 50)}" and "${clean(b.t).slice(0, 50)}"`,
        {
          left: Math.min(a.u.left, b.u.left),
          top: Math.min(a.u.top, b.u.top),
          width: Math.max(a.u.right, b.u.right) - Math.min(a.u.left, b.u.left),
          height: Math.max(a.u.bottom, b.u.bottom) - Math.min(a.u.top, b.u.top),
        },
        pathOf(b.el),
      );
      // Styles don't always tell whether something stands between the two. `restless.mjs` takes the lower one away and looks at the picture.
      const one = found.at(-1);
      const [left, top] = [Math.max(a.u.left, b.u.left, 0), Math.max(a.u.top, b.u.top, 0)];
      one.cross = [left, top, Math.min(a.u.right, b.u.right, vw) - left, Math.min(a.u.bottom, b.u.bottom, vh) - top].map(Math.round);
      (window.restlessUnder ??= new Map()).set(`${one.where}|${one.same}`, stack[lo]);
    }
    open.remove();
  }

  // A control under something that isn't its own.
  const presses = 'button, a[href], input:not([type="hidden"]), select, textarea, [role="button"], [role="tab"], [role="switch"]';
  for (const el of document.querySelectorAll(presses)) {
    if (
      !el.checkVisibility?.({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true }) ||
      el.closest('[inert]') ||
      ink(el) < 0.35
    )
      continue;
    const r = el.getBoundingClientRect();
    if (r.width < 6 || r.height < 6) continue;
    const c = clipOf(el);
    const v = {
      left: Math.max(r.left, c.left, 0),
      right: Math.min(r.right, c.right, vw),
      top: Math.max(r.top, c.top, 0),
      bottom: Math.min(r.bottom, c.bottom, vh),
    };
    if (v.right - v.left < 4 || v.bottom - v.top < 4) {
      continue;
    }
    if (
      !c.sx &&
      !c.sy &&
      c.by &&
      (r.right - c.right > Math.max(5, r.width * 0.12) ||
        c.left - r.left > Math.max(5, r.width * 0.12) ||
        r.bottom - c.bottom > Math.max(5, r.height * 0.25))
    )
      add(
        'a control is cut off',
        el,
        el.getAttribute('aria-label') || el.innerText || el.placeholder || el.tagName,
        r,
        `by ${pathOf(c.by)}`,
      );
    if (css(el).pointerEvents === 'none' || el.disabled) continue;
    const spots = [
      [0.5, 0.5],
      [0.2, 0.5],
      [0.8, 0.5],
      [0.5, 0.2],
      [0.5, 0.8],
    ].map(([fx, fy]) => document.elementFromPoint(v.left + (v.right - v.left) * fx, v.top + (v.bottom - v.top) * fy));
    const own = (hit) => hit && (hit === el || el.contains(hit) || hit.contains(el) || [...(el.labels ?? [])].some((l) => l.contains(hit)));
    if (spots.some(own)) continue;
    const over = spots.find(Boolean);
    if (!over) continue;
    // A dialog, a list or a sheet covers on purpose. A bar that stays covers what moves under it only until somebody scrolls on.
    let bar = null;
    let opened = false;
    for (let x = over; x && x !== document.body; x = x.parentElement) {
      if (
        x.matches('dialog, [role="dialog"], [popover], [role="tooltip"], [role="listbox"], [role="menu"], [role="status"], [role="alert"]')
      )
        opened = true;
      if (/fixed|sticky/.test(getComputedStyle(x).position)) bar = x;
    }
    if (opened) continue;
    if (bar) {
      const b = bar.getBoundingClientRect();
      if (b.width * b.height > vw * vh * 0.3) continue;
      const up = (b.top + b.bottom) / 2 < (v.top + v.bottom) / 2;
      let free = false;
      for (let x = el.parentElement; x && !free; x = x.parentElement) {
        if (x.contains(bar) && x !== root && x !== document.body) continue;
        const page = x === root || x === document.body;
        if (!page && !/auto|scroll/.test(getComputedStyle(x).overflowY)) continue;
        const [at, all, box] = page ? [scrollY, root.scrollHeight, vh] : [x.scrollTop, x.scrollHeight, x.clientHeight];
        free = up ? at > 4 : at + box < all - 4;
      }
      if (free) continue;
    }
    add('a control is covered', el, el.getAttribute('aria-label') || el.innerText || el.placeholder || el.tagName, r, `by ${pathOf(over)}`);
  }

  // Words nobody should meet, and two sentences that ran into each other.
  const bad = [
    [/\bNaN\b/, 'NaN'],
    [/\bundefined\b/, 'undefined'],
    [/\bInfinity\b|∞/, 'Infinity'],
    [/\[object [A-Z]/, 'an object'],
    [/Invalid Date/, 'Invalid Date'],
    [/�/, 'a broken letter'],
    [/(^|\s)null(\s|$|[.,])/, 'null'],
    [/\$\s*\$|%\s*%|[−+]\s*[−+]\s*\$?\d/, 'a sign twice'],
    [/\d\.(?!0{4})\d{10,}/, 'more decimals than anybody reads'],
    [/−\$0(\.0+)?(?![\d.])/, 'minus zero'],
    [/\$\d{5,}/, 'thousands without their comma'],
    [
      /\b(gateway|idempoten|payload|upstream|null pointer|stack trace|ECONN|TypeError|Unexpected token|fetch failed|Failed to fetch|Load failed)\b/i,
      'words only we use',
    ],
    [/\b(venue|identity|edge|trade|bank|ledger)\.[a-z_]{4,}\b/, 'a code instead of words'],
    [/\bTEST\b|\bpractice (account|exchange|money)\b|play money/i, 'calls itself a test'],
  ];
  for (const { el, t, u } of texts) {
    const w = t.replace(/\S+@\S+/g, 'mail');
    for (const [re, name] of bad) {
      if (!re.test(w)) continue;
      // Cents often stand in an element of their own: "−$0" and ".15" make one amount.
      if (name === 'minus zero' && !re.test(clean(el.parentElement?.innerText ?? ''))) continue;
      add('odd words', el, `${name}: ${t}`, u, name);
    }
    const joined = /[a-z)%…][.!?](?=[A-Z][a-z]{2,} )/.exec(w);
    if (joined) add('two sentences run together', el, w.slice(Math.max(0, joined.index - 30), joined.index + 40), u);
  }

  const waits = [];
  /** A wait behind an open sheet keeps nobody waiting. */
  const onTop = (el, u) => {
    const hit = document.elementFromPoint((u.left + u.right) / 2, (u.top + u.bottom) / 2);
    return Boolean(hit) && (hit === el || el.contains(hit) || hit.contains(el));
  };
  for (const { el, t, u } of texts) {
    const w = clean(t);
    if (
      w.length < 90 &&
      /^(Reading|Loading|Checking|Waiting for|Opening|Asking|Sending|Trying|Reconnecting|Allowing|Agreeing|Working|Still )\b.*(…|\.\.\.)?$/.test(
        w,
      ) &&
      /…|\.\.\.|^Reconnecting|^Waiting for/.test(w) &&
      onTop(el, u)
    )
      waits.push({
        words: w.slice(0, 80),
        where: pathOf(el),
        rect: [Math.round(u.left), Math.round(u.top), Math.round(u.width), Math.round(u.height)],
      });
  }

  for (const el of document.querySelectorAll('[aria-busy="true"]')) {
    const r = el.getBoundingClientRect();
    if (r.width > 20 && r.height > 8 && r.top < vh && r.bottom > 0 && getComputedStyle(el).visibility !== 'hidden' && onTop(el, r))
      waits.push({
        words: `busy: ${clean(el.getAttribute('aria-label') || el.innerText || '').slice(0, 40)}`,
        where: pathOf(el),
        rect: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)],
      });
  }

  const body = clean(document.body.innerText || '');
  return {
    found,
    waits,
    letters: body.length,
    text: body.slice(0, 24_000),
    stopped: /This (page|box) stopped|Something went wrong/.exec(body)?.[0] ?? null,
    path: location.pathname,
    mode: root.getAttribute('data-money-mode') ?? document.querySelector('[data-money-mode]')?.getAttribute('data-money-mode') ?? null,
    parts: document.getElementById('root')?.childElementCount ?? 0,
    dialogs: document.querySelectorAll('dialog[open], [role="dialog"]').length,
  };
}

/** Takes the lower one of two texts away, or gives it back. */
export function lower([key, away]) {
  const el = window.restlessUnder?.get(key);
  if (el) el.style.visibility = away ? 'hidden' : '';
}

/** Draws a frame round a finding for its picture. Taken away again by `unframe`. */
export function frame(rects) {
  const holder = document.createElement('div');
  holder.id = 'restless-frame';
  holder.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647';
  for (const [x, y, w, h] of rects) {
    const d = document.createElement('div');
    d.style.cssText = `position:fixed;left:${x - 5}px;top:${y - 5}px;width:${w + 10}px;height:${h + 10}px;border:2px solid #ff3df2;box-sizing:border-box`;
    holder.append(d);
  }
  (document.querySelector('dialog[open]:last-of-type') ?? document.documentElement).append(holder);
}
export function unframe() {
  document.getElementById('restless-frame')?.remove();
}
