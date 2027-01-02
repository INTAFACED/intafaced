/**
 * Feedback on the beta: the app leaves a button for it in its top bar, and ⌥T (Alt T) opens the same bubble. Type, Enter, type the next. beta-front.mjs puts
 * this file into the page and beta-tell.mjs keeps what comes; the product itself has only the empty place.
 *
 * The screen is copied before the bubble opens. Everything is written down in this browser as it is said, so a closed bubble, a lock or a closed page loses
 * nothing, and "Sent" stands there only once the beta's machine has it all.
 */
(() => {
  'use strict';
  if (window.top !== window || document.getElementById('beta-tell')) return;

  const AT = '/__beta/tell';
  const MB = 1024 * 1024;
  const MOST = { voice: 10 * 60, film: 2 * 3600, photo: 20 * MB, photos: 10, video: 1024 * MB, rooms: 500, points: 4000, typed: 20_000 };
  /** A video goes in pieces: what is recorded as it comes, a file in slices. */
  const PIECE = { ms: 4_000, bytes: 8 * MB };
  const TYPES = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'];
  const FILMS = ['video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'];
  const phone = matchMedia('(pointer: coarse)').matches;
  const here = phone ? 'phone' : 'computer';
  const after = (ms) => new Promise((done) => setTimeout(done, ms));
  const fresh = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');
  const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  const kept = (key, value) => {
    try {
      return value === undefined ? localStorage.getItem(key) : localStorage.setItem(key, value);
    } catch {
      return null;
    }
  };
  /** What was typed is down before the next letter. The store behind it takes a moment, and a page that is reloaded doesn't wait for it. */
  const TYPED = 'beta-tell-typed-';
  const jotted = () => {
    try {
      return Object.keys(localStorage).flatMap((key) => (key.startsWith(TYPED) ? [JSON.parse(localStorage.getItem(key))] : []));
    } catch {
      return [];
    }
  };
  const jot = ({ id, bubble, me, at, typed, answers, page }) =>
    kept(TYPED + id, JSON.stringify({ id, bubble, me, state: 'draft', at, typed, parts: [], answers, page, errors: [] }));
  const unjot = (id) => {
    try {
      localStorage.removeItem(TYPED + id);
    } catch {}
  };

  // ---------------------------------------------------------------- what goes wrong in the page, the last few
  const errors = [];
  const wrong = (words) => {
    errors.push({ at: Date.now(), words: String(words).slice(0, 300) });
    if (errors.length > 8) errors.shift();
  };
  addEventListener('error', (e) => e.message && !e.message.startsWith('ResizeObserver loop ') && wrong(e.message));
  addEventListener('unhandledrejection', (e) => wrong(e.reason?.message ?? e.reason));

  // ---------------------------------------------------------------- what is kept in this browser until it has arrived
  let base = null;
  const memory = { said: new Map(), bits: new Map() };
  const opened = () =>
    (base ??= new Promise((done, no) => {
      const ask = indexedDB.open('beta-tell', 1);
      ask.onupgradeneeded = () => {
        ask.result.createObjectStore('said');
        ask.result.createObjectStore('bits');
      };
      ask.onsuccess = () => {
        ask.result.onversionchange = () => ask.result.close();
        done(ask.result);
      };
      ask.onerror = ask.onblocked = () => no(ask.error);
    }));
  let onlyHere = false;
  const inBase = async (store, how, act) => {
    const db = await opened();
    return new Promise((done, no) => {
      const deal = db.transaction(store, how),
        ask = act(deal.objectStore(store));
      deal.oncomplete = () => done(ask?.result);
      deal.onerror = deal.onabort = () => no(deal.error);
    });
  };
  const span = (id) => IDBKeyRange.bound(`${id}/`, `${id}0`);
  const inside = (id, map) => [...map.keys()].filter((key) => key.startsWith(`${id}/`)).sort();
  const bitKey = (id, name, n) => `${id}/${name}/${String(n).padStart(5, '0')}`;
  const store = {
    /** `true`: it is on this device's disk. */
    async put(name, key, value) {
      try {
        // Safari has lost Blobs kept like this before. Plain bytes stay.
        const plain = value instanceof Blob ? { type: value.type, bytes: await value.arrayBuffer() } : structuredClone(value);
        await inBase(name, 'readwrite', (s) => s.put(plain, key));
        return true;
      } catch {
        memory[name].set(key, value);
        onlyHere = true;
        return false;
      }
    },
    async all() {
      const there = await inBase('said', 'readonly', (s) => s.getAll()).catch(() => []);
      return [...new Map([...there, ...memory.said.values()].map((one) => [one.id, one])).values()].sort((a, b) => a.at - b.at);
    },
    async bits(id, name) {
      const want = `${id}/${name}/`,
        keys = (await inBase('bits', 'readonly', (s) => s.getAllKeys(span(id))).catch(() => [])).filter((key) => key.startsWith(want)),
        out = [];
      for (const key of keys) out.push([key, await inBase('bits', 'readonly', (s) => s.get(key))]);
      for (const key of inside(id, memory.bits)) if (key.startsWith(want)) out.push([key, memory.bits.get(key)]);
      return out.sort(([a], [b]) => (a < b ? -1 : 1)).map(([, v]) => (v instanceof Blob ? v : new Blob([v.bytes], { type: v.type })));
    },
    async bit(id, name, n) {
      const key = bitKey(id, name, n),
        v = memory.bits.get(key) ?? (await inBase('bits', 'readonly', (s) => s.get(key)).catch(() => null));
      return !v || v instanceof Blob ? v : new Blob([v.bytes], { type: v.type });
    },
    async dropBit(id, name, n) {
      const key = bitKey(id, name, n);
      memory.bits.delete(key);
      await inBase('bits', 'readwrite', (s) => s.delete(key)).catch(() => {});
    },
    async drop(id, name = '') {
      const from = name ? `${id}/${name}/` : `${id}/`;
      for (const key of inside(id, memory.bits)) if (key.startsWith(from)) memory.bits.delete(key);
      await inBase('bits', 'readwrite', (s) => s.delete(IDBKeyRange.bound(from, `${from}\uffff`))).catch(() => {});
      if (name) return;
      memory.said.delete(id);
      unjot(id);
      await inBase('said', 'readwrite', (s) => s.delete(id)).catch(() => {});
    },
  };

  // ---------------------------------------------------------------- the picture of the screen
  const asData = (blob) =>
    new Promise((done, no) => {
      const r = new FileReader();
      r.onload = () => done(r.result);
      r.onerror = no;
      r.readAsDataURL(blob);
    });
  const files = new Map();
  /** A file of the page as a data address: a picture made from the page may ask for nothing. */
  const fileAt = (url) => {
    if (!files.has(url))
      files.set(
        url,
        fetch(url, { signal: AbortSignal.timeout(6_000) })
          .then((r) => (r.ok ? r.blob() : Promise.reject(new Error('no file'))))
          .then(asData)
          .catch(() => (files.delete(url), 'data:,')),
      );
    return files.get(url);
  };
  /** What is shown once to be kept, and what is typed to get in. */
  const SHOWN = 'code,.y-setup svg,.y-codes',
    TYPED_IN = 'input[type=password],input[autocomplete="one-time-code"],.dr-digits i',
    SECRET = `${SHOWN},${TYPED_IN}`;
  const PRESSED = 'button,a,label,summary,input,select,textarea,[role=button],[role=tab],[role=option],[role=menuitem],[role=switch]';
  const short = (text) => text.replace(/\s+/g, ' ').trim();
  /** What stands where the mouse is, in the words somebody reads there. Never what they typed, and nothing that lets anybody in. */
  const wordsOn = (from) => {
    if (!from?.closest || from === host || from.closest(SECRET)) return '';
    const named = (el) => {
      if (el.querySelector(SECRET)) return '';
      if (el.matches('input,select,textarea'))
        return short(el.getAttribute('aria-label') || el.labels?.[0]?.textContent || el.placeholder || el.name || '');
      const said =
        el.getAttribute('aria-label') || (el.textContent.length < 400 ? el.innerText || '' : '') || el.getAttribute('title') || '';
      return short(said).length <= 80 ? short(said) : '';
    };
    let el = from.closest(PRESSED) ?? from,
      words = '';
    for (let up = 0; el && el !== document.body && up < 4 && !(words = named(el)); up++) el = el.parentElement;
    const place = (el ?? from).parentElement?.closest('[aria-label],[role=dialog]')?.getAttribute('aria-label') ?? '';
    return [words, place !== words && place.length <= 40 ? short(place) : ''].filter(Boolean).join(' · ');
  };
  const SECRET_NAMES = ['password', 'passcode', 'pwd', 'code', 'otp', 'pin', 'secret', 'seed', 'mnemonic', 'phrase', 'proof', 'also'];
  const SECRET_NAME = new RegExp(SECRET_NAMES.join('|'), 'i');

  /** A page beside the app allows no style element. A sheet its own code makes is allowed everywhere. The answer takes it off again. */
  const wear = (where, css) => {
    let own;
    try {
      own = new CSSStyleSheet();
      own.replaceSync(css);
      where.adoptedStyleSheets = [...where.adoptedStyleSheets, own];
    } catch {
      const el = document.createElement('style');
      el.textContent = css;
      (where === document ? document.documentElement : where).append(el);
      return { sheet: el.sheet, off: () => el.remove() };
    }
    return { sheet: own, off: () => (where.adoptedStyleSheets = [...where.adoptedStyleSheets].filter((one) => one !== own)) };
  };

  /**
   * While a screen is recorded, no tab of the app draws any of it, so no frame can hold it, whenever it comes or goes. Words in its place say so.
   * The tab that records holds a lock, which ends with that tab whatever happens to it.
   */
  const VEIL = 'beta-tell-films-';
  const fields = SECRET_NAMES.flatMap((name) => ['name', 'id'].map((at) => `:is(input,textarea)[${at}*="${name}" i]`));
  const VEILED = `:is(${SHOWN}),:is(${SHOWN}) *{visibility:hidden!important;transition:none!important}
:is(${SHOWN})::before{content:"Hidden while recording";visibility:visible!important;transition:none!important;font:500 12px/1.4 system-ui,sans-serif;letter-spacing:0;color:#98a5a0;margin-inline-end:1ch}
:is(${[TYPED_IN, ...fields].join()}){-webkit-text-security:disc!important;transition:none!important}`;
  const tabs = window.BroadcastChannel ? new BroadcastChannel('beta-tell-films') : null;
  let covers = 0,
    veil = null;
  const cover = () => {
    covers++;
    veil ??= wear(document, VEILED);
    return () => {
      if (--covers) return;
      veil?.off();
      veil = null;
    };
  };
  /** Covered until no tab records any more. */
  const coverOthers = async () => {
    if (!navigator.locks) return;
    const uncover = cover();
    try {
      for (;;) {
        const { held } = await navigator.locks.query(),
          films_ = held.filter(({ name }) => name.startsWith(VEIL));
        if (!films_.length) break;
        await Promise.all(films_.map(({ name }) => navigator.locks.request(name, { mode: 'shared' }, () => {})));
      }
    } catch {}
    uncover();
  };
  if (tabs) tabs.onmessage = () => void coverOthers();
  void coverOthers();
  /** From before the browser asks what to record until the last frame is down. */
  const coverAll = () => {
    const uncover = cover();
    let free = null,
      over = false;
    navigator.locks
      ?.request(VEIL + fresh(), () => {
        if (over) return;
        tabs?.postMessage('');
        return new Promise((done) => (free = done));
      })
      .catch(() => {});
    return () => {
      if (over) return;
      over = true;
      free?.();
      uncover();
    };
  };
  /** Two frames of the page, drawn. A page nobody sees draws none. */
  const drawn = () => Promise.race([new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))), after(1_000)]);

  /** A rule written for `canvas` doesn't reach the picture that takes its place. */
  const STANDS =
    'position,display,left,top,right,bottom,width,height,margin,padding,border,z-index,opacity,transform,translate,scale,mix-blend-mode,filter,border-radius,object-fit,grid-area,align-self,justify-self,flex,order,visibility'.split(
      ',',
    );
  /** At once: what stands on the screen now, as a copy nobody has laid out yet. Everything slow comes later, in `picture`. */
  function copyOf() {
    const root = document.documentElement,
      W = innerWidth,
      H = innerHeight,
      live = root.getElementsByTagName('*'),
      twin = root.cloneNode(true),
      copies = twin.getElementsByTagName('*'),
      shots = [],
      moved = [],
      raised = [];
    // The copy has the same elements in the same order.
    for (let i = 0; i < live.length; i++) {
      const el = live[i],
        to = copies[i],
        tag = el.localName;
      if (el === host) to.dataset.gone = '';
      if (el.scrollTop || el.scrollLeft) moved.push([to, el.scrollLeft, el.scrollTop]);
      if (tag === 'canvas' || tag === 'video') {
        const box = el.getBoundingClientRect();
        if (box.width && box.height && box.bottom > 0 && box.top < H && box.right > 0 && box.left < W) {
          const sharp = Math.min(devicePixelRatio || 1, 2),
            shot = document.createElement('canvas'),
            looks = getComputedStyle(el);
          shot.width = Math.max(1, Math.round(box.width * sharp));
          shot.height = Math.max(1, Math.round(box.height * sharp));
          try {
            shot.getContext('2d').drawImage(el, 0, 0, shot.width, shot.height);
            shots.push([to, shot, STANDS.map((name) => `${name}:${looks.getPropertyValue(name)}`).join(';')]);
          } catch {}
        }
      } else if (tag === 'img') {
        const box = el.getBoundingClientRect();
        if (box.bottom > 0 && box.top < H && box.right > 0 && box.left < W) to.dataset.from = el.currentSrc || el.src;
        else to.removeAttribute('src');
      } else if (tag === 'input' || tag === 'textarea') {
        const secret = el.matches(SECRET) || SECRET_NAME.test(`${el.name} ${el.id}`);
        if (el.type === 'checkbox' || el.type === 'radio') to.toggleAttribute('checked', el.checked);
        else if (el.type !== 'file') {
          const value = secret ? '•'.repeat(Math.min(el.value.length, 8)) : el.value;
          if (tag === 'textarea') to.textContent = value;
          else to.setAttribute('value', value);
        }
      } else if (tag === 'option') to.toggleAttribute('selected', el.selected);
      if (el !== host && (tag === 'dialog' || el.hasAttribute('popover'))) {
        const over = tag === 'dialog' ? el.matches(':modal') : el.matches(':popover-open');
        if (over) raised.push([to, el.getBoundingClientRect(), tag === 'dialog' ? getComputedStyle(el, '::backdrop').backgroundColor : '']);
      }
    }
    return {
      twin,
      shots,
      moved,
      raised,
      W,
      H,
      size: getComputedStyle(root).fontSize,
      ground: getComputedStyle(document.body).backgroundColor,
      at: [scrollX, scrollY],
    };
  }

  const plain = (name) => String(name).replace(/["']/g, '').trim().toLowerCase();
  const usedFace = (rule, loaded) => {
    const family = plain(rule.style.getPropertyValue('font-family')),
      range = plain(rule.style.getPropertyValue('unicode-range')).replace(/\s/g, '');
    return loaded.some((f) => plain(f.family) === family && (!range || plain(f.unicodeRange).replace(/\s/g, '') === range));
  };
  /**
   * The sheet as it was written. What a browser prints of its own rules can lose some: Chrome leaves out `font: 450 var(--body)/1.28 …` once the same
   * rule also names a part of the font.
   */
  const asWritten = async (sheet, rules) => {
    if (rules.some((rule) => rule instanceof CSSImportRule)) return null;
    const text = sheet.href
      ? await fetch(sheet.href, { signal: AbortSignal.timeout(6_000) }).then((r) => (r.ok ? r.text() : null))
      : sheet.ownerNode?.textContent;
    return text?.trim() ? text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/@charset[^;]*;/g, '') : null;
  };
  async function rulesOf(sheet) {
    let rules;
    try {
      rules = [...sheet.cssRules];
    } catch {
      return '';
    }
    const loaded = [...document.fonts].filter((f) => f.status === 'loaded'),
      from = sheet.href || location.href,
      faces = rules.filter((rule) => rule instanceof CSSFontFaceRule),
      own = await asWritten(sheet, rules).catch(() => null);
    const out = faces.filter((rule) => usedFace(rule, loaded)).map((rule) => rule.cssText);
    if (own) out.push(own.replace(/@font-face\s*\{[^}]*\}/g, ''));
    else
      for (const rule of rules)
        if (rule instanceof CSSImportRule) out.push(rule.styleSheet ? await rulesOf(rule.styleSheet) : '');
        else if (!faces.includes(rule)) out.push(rule.cssText);
    let text = out.join('\n');
    for (const url of new Set([...text.matchAll(/url\(\s*(["']?)(?!data:|#)([^"')]+)\1\s*\)/g)].map((m) => m[2]))) {
      const full = new URL(url, from);
      text = text.replaceAll(url, full.origin === location.origin ? await fileAt(full.href) : 'data:,');
    }
    return text;
  }
  // One text for each sheet. A sheet that grew since is read again.
  const read = new Map();
  const styles = async () => {
    const all = [];
    for (const sheet of [...document.styleSheets, ...(document.adoptedStyleSheets ?? [])]) {
      if (sheet.disabled || sheet === veil?.sheet) continue;
      let size = 0;
      try {
        size = sheet.cssRules.length;
      } catch {}
      if (read.get(sheet)?.size !== size) read.set(sheet, { size, text: rulesOf(sheet) });
      const text = await read.get(sheet).text;
      const media = sheet.media?.mediaText;
      all.push(media ? `@media ${media}{${text}}` : text);
    }
    // A picture has no pointer and no sharpness of its own, so what this browser answers is written in.
    return all
      .join('\n')
      .replace(/:root\b/g, '.told-root')
      .replace(/@media\s+([^{}]+?)\s*\{/g, (_, asked) => `@media ${matchMedia(asked).matches ? 'all' : 'not all'} {`);
  };

  async function picture({ twin, shots, moved, raised, W, H, size, ground, at }) {
    for (const [to, shot, looks] of shots) {
      const img = document.createElement('img');
      for (const { name, value } of to.attributes) if (!/^(?:src|poster|width|height)$/.test(name)) img.setAttribute(name, value);
      img.style.cssText += `;${looks}`;
      // `toBlob` waits for a quiet moment, and a desk with moving prices has none for seconds.
      img.src = shot.toDataURL();
      to.replaceWith(img);
      await after(0);
    }
    await Promise.all(
      [...twin.querySelectorAll('img[data-from]')].map(async (img) => {
        for (const name of ['srcset', 'sizes', 'loading', 'crossorigin']) img.removeAttribute(name);
        img.src = img.dataset.from.startsWith('data:') || !img.dataset.from ? img.dataset.from : await fileAt(img.dataset.from);
      }),
    );
    for (const el of twin.querySelectorAll('script,noscript,style,link,meta,iframe,[data-gone]')) el.remove();
    for (const el of twin.querySelectorAll(SECRET)) if (el.localName !== 'input') el.textContent = '•••';
    const shift = (el, x, y) => (el.style.translate = `${-x}px ${-y}px`);
    for (const [to, x, y] of moved) for (const one of to.children) if (to !== twin && to.localName !== 'body') shift(one, x, y);
    const body = twin.querySelector('body');
    if (body && (at[0] || at[1])) for (const one of body.children) if (!/fixed/.test(one.style.position)) shift(one, ...at);
    for (const [to, box, behind] of raised) {
      if (behind) {
        const shade = document.createElement('div');
        shade.style.cssText = `position:fixed;inset:0;z-index:2147483646;background:${behind}`;
        body?.append(shade);
      }
      to.removeAttribute('popover');
      to.setAttribute('open', '');
      to.style.cssText += `;display:${to.style.display || 'block'};position:fixed;inset:auto;left:${box.left}px;top:${box.top}px;width:${box.width}px;height:${box.height}px;margin:0;max-width:none;max-height:none;translate:none;z-index:2147483647`;
      body?.append(to);
    }
    twin.classList.add('told-root');
    twin.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
    twin.style.cssText += `;display:block;width:${W}px;height:${H}px;overflow:hidden`;
    const still =
      '*,*::before,*::after{animation-delay:-9999s!important;animation-play-state:paused!important;transition:none!important;caret-color:transparent!important}';
    const css = `${await styles()}\n${still}`.replaceAll(']]>', ']] >');
    const markup = new XMLSerializer()
      .serializeToString(twin)
      // What may not stand in such a file at all.
      .replace(/[^\P{Cc}\t\n\r]|[\ufffe\uffff]/gu, '');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" style="font-size:${size}"><style><![CDATA[${css}]]></style><foreignObject x="0" y="0" width="${W}" height="${H}">${markup}</foreignObject></svg>`,
      img = new Image();
    await new Promise((done, no) => {
      img.onload = done;
      img.onerror = () => no(new Error('the page could not be drawn'));
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    });
    const sharp = Math.min(devicePixelRatio || 1, 2, Math.sqrt(8e6 / (W * H))),
      sheet = document.createElement('canvas'),
      pen = sheet.getContext('2d');
    sheet.width = Math.round(W * sharp);
    sheet.height = Math.round(H * sharp);
    // Safari draws the letters and pictures inside only some moments after it says that it is ready.
    const safari = /^((?!chrome|android).)*safari/i.test(navigator.userAgent);
    for (let n = 0; n < (safari ? 4 : 1); n++) {
      if (n) await after(150);
      pen.fillStyle = /rgba\(.*, 0\)|transparent/.test(ground) ? '#080909' : ground;
      pen.fillRect(0, 0, sheet.width, sheet.height);
      pen.drawImage(img, 0, 0, sheet.width, sheet.height);
    }
    const as = (type, q) => new Promise((done) => sheet.toBlob(done, type, q));
    const webp = await as('image/webp', 0.86);
    return webp?.type === 'image/webp' ? webp : await as('image/jpeg', 0.88);
  }

  // ---------------------------------------------------------------- what it looks like
  const host = document.createElement('div');
  host.id = 'beta-tell';
  const shade = host.attachShadow({ mode: 'open' });
  const icon = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  const MIC = icon('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>');
  const CROSS = icon('<path d="m6 6 12 12M18 6 6 18"/>');
  const PLUS = icon('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m3 16 5-5 5 5 3-3 5 5"/>');
  const SCREEN = icon(
    '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8"/><circle cx="12" cy="10.5" r="2.2" fill="currentColor"/>',
  );
  const UP = icon('<path d="M12 19V5m-6 6 6-6 6 6"/>');
  shade.innerHTML = `<div class="all"><section class="sheet" role="dialog" aria-label="Feedback" hidden></section><p class="line" role="status" hidden></p><div class="film" role="status" aria-live="off" hidden><i></i><span>Recording <b class="long">0:00</b></span><em hidden></em><button type="button" data-do="cut">Stop</button></div></div>`;
  wear(
    shade,
    `
:host{all:initial;position:fixed;inset:0;width:auto;height:auto;margin:0;padding:0;border:0;background:none;overflow:visible;pointer-events:none;z-index:2147483000;color:#eef1f0;font:400 13px/1.45 var(--f);-webkit-font-smoothing:antialiased;color-scheme:dark}
*{box-sizing:border-box}[hidden]{display:none!important}
svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;display:block}
button,label,textarea{font:inherit;color:inherit;margin:0;pointer-events:auto;-webkit-tap-highlight-color:transparent}
button,label{cursor:pointer;touch-action:manipulation}
:focus{outline:none}:focus-visible{outline:2px solid #dfe5e2;outline-offset:1px}
.sheet,.line{position:absolute;pointer-events:auto;border:1px solid #ffffff2b;border-radius:10px;background:linear-gradient(#1b2120f2,#0e1211f5);box-shadow:0 18px 60px #000c,inset 0 1px 0 #ffffff14;-webkit-backdrop-filter:blur(22px);backdrop-filter:blur(22px)}
.flat .sheet,.flat .line{border-radius:5px;background:#1a1c1f;border-color:#3a3d42;box-shadow:0 14px 40px #000b;-webkit-backdrop-filter:none;backdrop-filter:none}
.sheet{width:348px;padding:10px;display:flex;flex-direction:column;gap:9px}
.phone .sheet{width:auto;left:8px;right:8px;font-size:15px}
.ours{padding:1px 2px 1px 10px;border-left:2px solid #7ee8b5;white-space:pre-wrap;overflow-wrap:anywhere}
.said{display:flex;flex-direction:column;gap:7px;overflow-y:auto;max-height:min(38vh,300px);padding:2px 2px 0;overscroll-behavior:contain}.said:empty{display:none}
.said p{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}
.said small{display:block;color:#98a5a0;font-size:11.5px}.said small.ok{color:#7ee8b5}
.box{border:1px solid #ffffff26;border-radius:7px;background:#0007}.flat .box{border-radius:4px;background:#0f1113;border-color:#34373c}
.box:focus-within{border-color:#ffffff61}
textarea{display:block;width:100%;padding:9px 10px;min-height:58px;max-height:34vh;resize:none;border:0;background:none;field-sizing:content}
textarea:focus-visible{outline:none}textarea::placeholder{color:#8b9793;opacity:1}
.phone textarea{font-size:16px}
.talk{display:flex;align-items:center;gap:9px;padding:0 10px 8px;color:#b9c6c1;font-variant-numeric:tabular-nums}
canvas{flex:1;min-width:0;height:26px}
.row{display:flex;flex-wrap:wrap;gap:6px;padding:0 10px 9px}.row:empty{display:none}
.pic{position:relative;height:44px;min-width:24px;border-radius:4px;border:1px solid #ffffff2e;background:#ffffff0a;overflow:hidden}
.pic img{height:100%;max-width:92px;display:block;object-fit:cover}
.pic button{position:absolute;right:0;top:0;padding:2px;border:0;border-radius:0 0 0 4px;background:#000c;color:#fff}.pic svg{width:12px;height:12px}
.clip{display:flex;align-items:center;gap:7px;height:30px;padding:0 4px 0 9px;border-radius:4px;border:1px solid #ffffff2e;background:#ffffff0a;font-variant-numeric:tabular-nums}
.film{position:absolute;display:flex;align-items:center;gap:8px;height:30px;padding:0 4px 0 11px;border:1px solid #ffffff3d;border-radius:8px;background:#15191a;color:#eef1f0;white-space:nowrap;font-variant-numeric:tabular-nums;pointer-events:auto;cursor:default;box-shadow:0 6px 20px #0009}
.flat .film{border-radius:5px;background:#1a1c1f}
.film i{width:8px;height:8px;border-radius:50%;background:#ff6b6b}.film em{font-style:normal;color:#e8c07d}
.film button{height:22px;padding:0 10px;border:0;border-radius:4px;background:#e6ecea;color:#0b0f0e;font-weight:600}.film button:hover{background:#fff}
.hint{margin:0;padding:0 2px;color:#98a5a0;font-size:12px}.phone .hint{font-size:13px}
.phone .pic{height:52px}.phone .pic svg{width:18px;height:18px}
.acts{display:flex;align-items:center;gap:4px}
.acts>button,.acts>label{height:30px;min-width:32px;padding:0 7px;display:flex;align-items:center;justify-content:center;gap:6px;border:0;border-radius:5px;background:none;color:#b9c6c1;position:relative}
.phone .acts>button,.phone .acts>label{height:44px;min-width:44px}
.acts>button:hover,.acts>label:hover{background:#ffffff14;color:#fff}
.acts input{position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer;font-size:0}
.acts label:focus-within{outline:2px solid #dfe5e2}
.acts .mic.on{color:#7ee8b5;background:#7ee8b51f}
.acts .gap{flex:1}
.acts .send{color:#0b0f0e;background:#e6ecea;font-weight:600;padding:0 9px}.acts .send:hover{background:#fff;color:#0b0f0e}
.x{padding:2px;border:0;background:none;color:#98a5a0}.x:hover{color:#fff}.x svg{width:13px;height:13px}
.note{margin:0;padding:0 2px;color:#c4cfcb}.note:empty{display:none}
.to{align-self:flex-start;padding:0 2px;border:0;background:none;color:#7ee8b5;text-decoration:underline;text-underline-offset:3px}
.line{max-width:min(320px,calc(100vw - 16px));margin:0;padding:8px 12px}
`,
  );
  const $ = (q) => shade.querySelector(q);
  const all = $('.all'),
    sheet = $('.sheet'),
    line = $('.line'),
    pill = $('.film');
  all.classList.toggle('phone', phone);
  const made = (html) => {
    const t = document.createElement('template');
    t.innerHTML = html;
    return t.content.firstElementChild;
  };
  // What the app's own button shows of it. The app knows only that somebody takes feedback here.
  const marks = document.createElement('style');
  marks.textContent = `button[data-tell]{position:relative}html[data-feedback~=news] button[data-tell]>[data-news]{right:-3px;top:-3px;width:8px;height:8px;border-radius:50%;background:#7ee8b5;box-shadow:0 0 0 2px #0b0f0e}html[data-feedback~=open] button[data-tell]{background:#ffffff24;color:#fff}`;
  const mark = () => {
    const now_ = [!sheet.hidden && 'open', letters.some((l) => !l.seen) && 'news'].filter(Boolean).join(' ');
    if (document.documentElement.dataset.feedback !== now_) document.documentElement.dataset.feedback = now_;
  };

  // ---------------------------------------------------------------- the key
  const mac = /Mac|iP(?:hone|ad|od)/.test(navigator.platform || navigator.userAgent);
  const KEY = mac ? '⌥T' : 'Alt T';
  const alone = () => Boolean(navigator.standalone || matchMedia('(display-mode: standalone)').matches);
  /** AltGraph writes letters on many keyboards, and on a Mac ⌥ counts as both. A browser keeps ⌘T for a new tab and no page hears it. Where the app has a window of its own it arrives, and means this. */
  const isKey = (e) =>
    e.code === 'KeyT' &&
    !e.shiftKey &&
    ((e.altKey && !e.metaKey && !e.ctrlKey && (mac || !e.getModifierState?.('AltGraph'))) ||
      (!e.altKey && e.metaKey === mac && e.ctrlKey === !mac && alone()));

  // ---------------------------------------------------------------- where it stands
  const SLOT = 'button[data-tell]';
  /** The app's button as it can be seen now. One behind a sheet of the app doesn't count. */
  const button = () =>
    [...document.querySelectorAll(SLOT)].find((one) => {
      const r = one.getBoundingClientRect();
      if (!r.width || one.closest('[inert],[data-shut]')) return false;
      const on = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !on || on === host || one.contains(on);
    });
  /** How much of the screen a phone's keyboard takes. */
  const keyboard = () => {
    const seen = window.visualViewport;
    return phone && seen ? Math.max(0, innerHeight - seen.height * seen.scale - seen.offsetTop) : 0;
  };
  const level = () => {
    // The desk draws its whole page larger or smaller. This keeps its own size and measures as the screen does.
    const drawn = host.currentCSSZoom ?? 1;
    all.style.zoom = drawn === 1 ? '' : String(1 / drawn);
    const at = button()?.getBoundingClientRect();
    if (!pill.hidden) {
      // It takes the button's own place, so it covers nothing of the app.
      pill.style.left = `${Math.max(8, Math.min(at?.left ?? innerWidth, innerWidth - pill.offsetWidth - 8))}px`;
      pill.style.top = `${at ? Math.max(2, at.top + at.height / 2 - pill.offsetHeight / 2) : 8}px`;
    }
    for (const one of [sheet, line]) {
      if (one.hidden) continue;
      const r = at ?? { left: innerWidth, bottom: 46 },
        room = innerHeight - keyboard() - 8;
      if (one === line || !phone) one.style.left = `${Math.max(8, Math.min(r.left, innerWidth - one.offsetWidth - 8))}px`;
      one.style.top = `${Math.max(8, Math.min(r.bottom + 7, room - one.offsetHeight))}px`;
    }
  };

  /** A sheet of the app that shuts out everything beside it would shut this out too, so it goes inside the one on top. */
  const modals = [];
  const top = () => {
    while (modals.length && !(modals.at(-1).isConnected && modals.at(-1).matches(':modal'))) modals.pop();
    const full = document.fullscreenElement;
    return (
      modals.at(-1) ??
      [...document.querySelectorAll('dialog')].filter((d) => d.open && d.matches(':modal')).at(-1) ??
      (full && !/^(?:video|canvas|img)$/.test(full.localName) ? full : document.body)
    );
  };
  const settle = () => {
    const to = top();
    if (!to) return;
    if (host.parentNode !== to) {
      const typing = shade.activeElement;
      to.append(host);
      if (typing) typing.focus({ preventScroll: true });
    }
    if (host.showPopover && !host.matches(':popover-open'))
      try {
        host.showPopover();
      } catch {}
    level();
  };
  const opens = window.HTMLDialogElement?.prototype;
  if (opens?.showModal) {
    const was = opens.showModal;
    opens.showModal = function (...given) {
      const got = was.apply(this, given);
      modals.push(this);
      queueMicrotask(settle);
      return got;
    };
  }

  // ---------------------------------------------------------------- one bubble, and the message that is being written in it
  let bubble = null; // {id, letter, from}
  let now = null;
  let film = null; // the recording of the screen that is running
  let drafts = []; // what was written and not sent, for the next bubble
  /**
   * Who is signed in, as the beta's door says it to this page. Null: nobody has said yet. Two people may use one browser, so what is stored here is shown
   * and sent only for exactly this person, and each time a bubble opens the door is asked again.
   */
  let me = null;
  /** What was begun here since the door was last asked. It belongs to whom the next answer names. */
  const nameless = new Set();
  let letters = [];
  const save = (item) => {
    const {
      id,
      bubble: of,
      me: whose,
      state,
      at,
      typed,
      parts,
      answers,
      page,
      errors: went,
      filming = false,
      open: running = false,
    } = item;
    const down = store.put('said', id, {
      id,
      bubble: of,
      me: whose,
      state,
      at,
      typed,
      parts,
      answers,
      page,
      errors: went,
      filming,
      open: running,
    });
    return down.then((ok) => {
      if (ok && item.typed === typed) unjot(id);
      return ok;
    });
  };
  const whole = (item) => item.parts.filter((p) => p.size > 0);
  const own = (item) => item.typed.trim() !== '' || item.parts.some((p) => p.name !== 'screen' && p.size > 0);
  /** The one that is running has written down its own length up to the last piece, so it is counted by the clock alone. */
  const seconds = (item) =>
    item.parts.reduce((sum, p) => sum + (p === mic?.part || !p.name.startsWith('voice-') ? 0 : (p.seconds ?? 0)), 0) +
    (mic?.item === item ? mic.sofar() : 0);
  /** While somebody says something, the page isn't reloaded away under them. */
  const busy = () => (bubble || film ? (host.dataset.busy = '') : delete host.dataset.busy);
  const copied = () => {
    try {
      return copyOf();
    } catch (e) {
      wrong(`The screen could not be copied: ${e?.message}`);
      return null;
    }
  };
  const placeNow = () => ({
    where: location.pathname + location.search,
    title: document.title.slice(0, 120),
    screen: `${innerWidth}×${innerHeight} @${Math.round((devicePixelRatio || 1) * 100) / 100}`,
    touch: phone,
    installed: alone(),
    language: navigator.language,
    zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    net: navigator.onLine === false ? 'offline' : (navigator.connection?.effectiveType ?? ''),
    since: Math.round(performance.now() / 1000),
  });
  const fill = () => {
    now = {
      id: fresh(),
      bubble: bubble.id,
      me: bubble.sure ? me : null,
      state: 'draft',
      at: 0,
      typed: '',
      parts: [],
      urls: {},
      answers: bubble.letter?.id ?? null,
      page: null,
      errors: [],
    };
    if (!now.me) nameless.add(now);
    void hold(now);
  };
  /** The first letter, word or picture: from here on it is a message, and this is the moment it is about. */
  function begin(item) {
    if (item.at) return;
    const shot = bubble?.shot;
    if (bubble) bubble.shot = null;
    item.at = Date.now();
    item.page = placeNow();
    item.errors = errors.slice();
    // The recorder marks the moment on its tape, and hands over what was pressed until now.
    dispatchEvent(new CustomEvent('intafaced:told', { detail: item.id }));
    const part = { name: 'screen', type: 'image/webp', size: 0 };
    item.parts.push(part);
    item.shot = after(0)
      .then(() => picture(shot ?? copied()))
      .then(async (blob) => {
        if (!blob || !item.parts.includes(part)) return;
        Object.assign(part, { type: blob.type, size: blob.size });
        await store.put('bits', `${item.id}/screen/0`, blob);
        item.urls.screen = URL.createObjectURL(blob);
      })
      .catch((e) => {
        item.parts = item.parts.filter((p) => p !== part);
        item.errors.push({ at: Date.now(), words: `The picture of the screen failed: ${e?.message}` });
        if (now === item) say(`Your screen didn’t come along. ${phone ? 'Add' : 'Paste'} a screenshot if it helps.`);
      })
      .then(() => {
        if (now === item) pictures();
        return save(item);
      });
  }

  // ---- talking
  let mic = null;
  async function listen(item) {
    if (mic || item.asking) return;
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) return say('There is no microphone here. Type it instead.');
    item.asking = true;
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (e) {
      item.asking = false;
      if (now !== item) return;
      return say(
        e?.name === 'NotAllowedError'
          ? 'The microphone is off for this page. Type it instead.'
          : e?.name === 'NotFoundError'
            ? 'No microphone was found. Type it instead.'
            : 'The microphone didn’t start. Press it again, or type.',
      );
    }
    item.asking = false;
    const track = stream.getAudioTracks()[0];
    // They sent it, or closed the bubble, while the browser was still asking.
    if (now !== item || !track) return stream.getTracks().forEach((t) => t.stop());
    begin(item);
    const type = TYPES.find((t) => MediaRecorder.isTypeSupported?.(t));
    let recorder;
    try {
      recorder = new MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), audioBitsPerSecond: 40_000 });
    } catch {
      recorder = new MediaRecorder(stream);
    }
    const n = 1 + Math.max(0, ...item.parts.map((p) => Number(/^voice-(\d+)$/.exec(p.name)?.[1] ?? 0))),
      part = { name: `voice-${n}`, type: recorder.mimeType || type || 'audio/webm', at: Date.now(), seconds: 0, size: 0 },
      began = performance.now(),
      writes = [];
    let bit = 0,
      over;
    const ended = new Promise((done) => (over = done));
    const sofar = () => (performance.now() - began) / 1000;
    item.parts.push(part);
    recorder.ondataavailable = (e) => {
      if (!e.data?.size) return;
      part.size += e.data.size;
      part.seconds = Math.round(sofar() * 10) / 10;
      const key = bitKey(item.id, part.name, bit++);
      writes.push(store.put('bits', key, e.data).then(() => save(item)));
    };
    recorder.onstop = () => over();
    recorder.onerror = () => stop('cut');
    const ears = hears(stream);
    const stop = async (why) => {
      if (mic !== mine) return ended;
      mic = null;
      part.seconds = Math.round(sofar() * 10) / 10;
      if (now === item) {
        if (why === 'cut') {
          item.cut = true;
          say(part.seconds > 1 ? 'It was cut off. What you said is still here.' : 'It was cut off before we heard anything.');
        } else if (why === 'full') say('That’s ten minutes. Send it, then go on.');
        else say('');
        draw();
      }
      if (recorder.state !== 'inactive')
        try {
          recorder.stop();
        } catch {
          over();
        }
      else over();
      await Promise.race([ended, after(2_000)]);
      stream.getTracks().forEach((t) => t.stop());
      ears.end();
      await Promise.all(writes);
      await save(item);
      if (now === item) draw();
      return ended;
    };
    const mine = (mic = {
      item,
      part,
      stop,
      sofar,
      ears,
      flush: () => recorder.state === 'recording' && recorder.requestData(),
      dead: () => recorder.state === 'inactive' || track.readyState === 'ended',
    });
    track.onended = () => stop('cut');
    // Another app or a call takes the microphone. A blink of it is nothing.
    track.onmute = () => setTimeout(() => track.muted && stop('cut'), 1_500);
    recorder.start(2_000);
    say('');
    draw();
  }
  /** How loud it is, for the wave, and whether anything was heard at all. */
  function hears(stream) {
    const past = [];
    let context,
      reader,
      bytes,
      heard = false,
      sure = false;
    try {
      context = new (window.AudioContext ?? window.webkitAudioContext)();
      reader = context.createAnalyser();
      reader.fftSize = 512;
      bytes = new Uint8Array(reader.fftSize);
      context.createMediaStreamSource(stream).connect(reader);
      void context.resume?.().catch(() => {});
    } catch {}
    return {
      past,
      look() {
        if (!reader || context.state !== 'running') return past.push(0.08);
        sure = true;
        reader.getByteTimeDomainData(bytes);
        let sum = 0;
        for (const b of bytes) sum += (b - 128) ** 2;
        const loud = Math.sqrt(sum / bytes.length) / 128;
        if (loud > 0.012) heard = true;
        past.push(Math.min(1, Math.sqrt(loud) * 1.5));
        if (past.length > 120) past.shift();
      },
      /** Null: this browser doesn't tell. */
      heard: () => (sure ? heard : null),
      end: () => void context?.close?.().catch(() => {}),
    };
  }

  // ---- recording the screen, with their voice
  const films = !phone && Boolean(navigator.mediaDevices?.getDisplayMedia && window.MediaRecorder);
  const nextOf = (item, kind) =>
    `${kind}-${1 + Math.max(0, ...item.parts.filter((p) => p.name.startsWith(`${kind}-`)).map((p) => Number(p.name.slice(kind.length + 1))))}`;
  /** The beta's machine takes in a recording whose page went away. This one they ended themselves, and only they send it. */
  async function stopped(item) {
    const r = await post(`/left?id=${item.id}&me=${item.me ?? ''}`, '', {}, 20_000).catch(() => null);
    if (!r?.ok || !item.open) return;
    item.open = false;
    if (item.state === 'draft') await save(item);
  }
  /**
   * The pieces of a running recording, on their way in order. Without a line they wait in this browser and go first once it is back, and each one is
   * let go here when our machine has it, so that two hours don't fill somebody's disk.
   */
  const senders = new Map();
  function sender(item, part) {
    const owing = [];
    let over = false,
      running = null,
      known = 0;
    const run = async () => {
      while (owing.length && !over && item.me) {
        const n = owing[0],
          blob = await store.bit(item.id, part.name, n);
        const no = blob
          ? await piece(item, part, n, blob).then(
              () => 0,
              (e) => e.status ?? 1,
            )
          : 0;
        if (no && no !== 400 && no !== 413) return no;
        owing.shift();
        // Where they are is told as they go, for the recording whose page goes away.
        const rooms = part.rooms.length;
        if (item.filming && known !== rooms) {
          const r = await post('/begun', about({ ...item, parts: whole(item) }), { 'content-type': 'application/json' }, 20_000).catch(
            () => null,
          );
          if (r?.ok) known = rooms;
        }
      }
      return 0;
    };
    const go = () => (running ??= run().finally(() => (running = null)));
    const mine = {
      add: (n) => (owing.push(n), void go()),
      /** They ended it: the rest goes up while they still write, and then it is theirs to send or not. */
      async end() {
        while (!over) {
          const no = await go();
          if (no === 403 || !item.me) return;
          if (!owing.length) return over ? null : stopped(item);
          await after(10_000);
        }
      },
      /** Whoever sends it, or throws it away, goes on from here alone. */
      async halt() {
        over = true;
        senders.delete(`${item.id}/${part.name}`);
        await running;
      },
    };
    senders.set(`${item.id}/${part.name}`, mine);
    return mine;
  }
  const haltAll = (id, name = '') =>
    Promise.all([...senders].filter(([key]) => key.startsWith(`${id}/${name}`)).map(([, one]) => one.halt()));
  async function shoot(item) {
    if (film || item.asking) return;
    if (mic) await mic.stop('by hand');
    item.asking = true;
    // Enough for the smallest letters of a desk, and no more than a laptop can write down beside it.
    const fine = Math.min(devicePixelRatio || 1, Math.sqrt(4e6 / (innerWidth * innerHeight)));
    const uncover = coverAll();
    let screen, voice;
    try {
      // The browser asks for the screen first: that question needs the press, the one for the microphone doesn't.
      screen = await navigator.mediaDevices.getDisplayMedia({
        video: {
          displaySurface: 'browser',
          frameRate: { ideal: 10, max: 12 },
          width: { max: Math.round(innerWidth * fine) },
          height: { max: Math.round(innerHeight * fine) },
        },
        audio: false,
        preferCurrentTab: true,
        selfBrowserSurface: 'include',
        surfaceSwitching: 'include',
      });
    } catch (e) {
      item.asking = false;
      uncover();
      if (now === item && e?.name !== 'NotAllowedError') say('The recording didn’t start. Press it again, or add a video.');
      return;
    }
    if (now === item) say('Allow the microphone too, so we hear you. Without it there is no sound.');
    voice = await navigator.mediaDevices
      .getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
      .catch(() => null);
    await drawn();
    item.asking = false;
    const picture_ = screen.getVideoTracks()[0],
      sound = voice?.getAudioTracks()[0] ?? null,
      tracks = [picture_, sound].filter(Boolean),
      release = () => {
        tracks.forEach((t) => t.stop());
        uncover();
      };
    if (now !== item || !picture_ || picture_.readyState === 'ended') return release();
    begin(item);
    const type = FILMS.find((t) => MediaRecorder.isTypeSupported?.(t)),
      recorder = new MediaRecorder(new MediaStream(tracks), {
        ...(type ? { mimeType: type } : {}),
        videoBitsPerSecond: 2_000_000,
        audioBitsPerSecond: 48_000,
        // Somebody looks for a moment in it later, and finds it from the picture before.
        videoKeyFrameIntervalDuration: 5_000,
      }),
      part = {
        name: nextOf(item, 'video'),
        type: recorder.mimeType || type || 'video/webm',
        at: Date.now(),
        seconds: 0,
        size: 0,
        pieces: 0,
        rooms: [],
        points: [],
      },
      sends = sender(item, part),
      sofar = () => (performance.now() - began) / 1000,
      ears = voice && hears(voice),
      of = bubble.id;
    let over,
      began = performance.now(),
      writes = Promise.resolve(),
      ticks;
    // "This one here" is clear only from the mouse. What it is on, and what they press, is kept by the words that stand there.
    let mouse = null,
      onIt = '';
    const point = (words, press) => {
      const at = Math.round(sofar() * 10) / 10;
      if ((words || !press) && part.points.length < MOST.points) part.points.push({ at, words, ...(press ? { press } : {}) });
    };
    const moves = (e) => (mouse = [e.clientX, e.clientY]);
    const presses = (e) => e.isTrusted !== false && !e.composedPath().includes(host) && point(wordsOn(e.target), true);
    const look = () => {
      const words = mouse ? wordsOn(document.elementFromPoint(...mouse)) : '';
      // A price under a still mouse moves, and it is the same place.
      const place = words.replace(/[\d.,+−%-]/g, '');
      if (place !== onIt) point(words);
      onIt = place;
    };
    addEventListener('pointermove', moves, { capture: true, passive: true });
    addEventListener('click', presses, true);
    /** Which room is on the screen from which second on. */
    const room = () => {
      const where = location.pathname + location.search;
      if (part.rooms.at(-1)?.where !== where && part.rooms.length < MOST.rooms) part.rooms.push({ at: Math.round(sofar()), where });
    };
    /** The laptop slept: the recording stood still and the clock didn't, so every minute after it would be a wrong one. */
    const slept = () => Math.abs(Date.now() - part.at - sofar() * 1000) > 5_000;
    // Close to its second nought. On a busy laptop it is told seconds too late, so the exact one is counted back from `ended`.
    recorder.onstart = () => {
      part.at = Date.now();
      began = performance.now();
    };
    const ended = new Promise((done) => (over = done));
    item.parts.push(part);
    item.filming = item.open = true;
    recorder.ondataavailable = (e) => {
      if (!e.data?.size) return;
      const n = part.pieces++,
        long = Math.round(sofar() * 10) / 10;
      part.size += e.data.size;
      part.seconds = long;
      writes = writes
        .then(() => store.put('bits', bitKey(item.id, part.name, n), e.data))
        .then(() => save(item))
        .then(() => sends.add(n));
      if (long >= MOST.film) void stop('full');
    };
    recorder.onstop = () => over();
    recorder.onerror = () => void stop('cut');
    const stop = async (why) => {
      if (film !== mine) return;
      film = null;
      clearInterval(ticks);
      removeEventListener('pointermove', moves, { capture: true });
      removeEventListener('click', presses, true);
      pill.hidden = true;
      if (recorder.state !== 'inactive') {
        if (why !== 'slept') part.ended = Date.now();
        recorder.stop();
      } else over();
      await Promise.race([ended, after(3_000)]);
      release();
      ears?.end();
      await writes;
      // It is no longer theirs to see here. It goes out, as it is, once its own person is back.
      if (why === 'somebody else') {
        busy();
        await save(item);
        return item.free?.();
      }
      item.filming = false;
      await save(item);
      void sends.end();
      item.note =
        why === 'full'
          ? 'That’s two hours. Enter sends it, and you can record on.'
          : why === 'slept'
            ? 'Your computer slept, so the recording ended. What you showed is here. Enter sends it, and you can record on.'
            : why === 'cut'
              ? 'The recording stopped. What you showed is here. Enter sends it.'
              : 'Add a line if you like. Enter sends it.';
      if (bubble) close();
      open(null, { back: { item, id: of } });
    };
    const mine = (film = { item, stop, flush: () => recorder.state === 'recording' && recorder.requestData() });
    picture_.onended = () => void stop('by hand');
    const tick = () => {
      const s = sofar(),
        deaf = $('.film em');
      $('.film .long').textContent = clock(s);
      ears?.look();
      const quiet_ = !sound || sound.readyState === 'ended' ? 'No sound' : s > 8 && ears.heard() === false ? 'We can’t hear you' : '';
      if (deaf.textContent !== quiet_) deaf.textContent = quiet_;
      deaf.hidden = !quiet_;
      level();
      room();
      look();
      if (slept()) void stop('slept');
      else if (recorder.state === 'inactive') void stop('cut');
      else if (s >= MOST.film) void stop('full');
    };
    // The bubble makes room: they show it in the app itself.
    hide();
    pill.hidden = false;
    busy();
    recorder.start(PIECE.ms);
    tick();
    ticks = setInterval(tick, 500);
  }

  // ---- the bubble
  function say(words) {
    if (now) now.note = words;
    const p = $('.note');
    if (p) p.textContent = words;
    level();
  }
  let ticking = null;
  function draw() {
    const item = now,
      row = $('.talk');
    if (!item || !row) return;
    const s = seconds(item),
      shown = !row.hidden;
    row.hidden = !mic && s < 0.5;
    if (shown === row.hidden) level();
    $('.time').textContent = clock(s);
    const pressed = $('.mic');
    pressed.classList.toggle('on', Boolean(mic));
    pressed.setAttribute('aria-label', mic ? 'Stop the microphone' : s ? 'Go on talking' : 'Talk');
    $('[data-do=unsay]').hidden = Boolean(mic);
    clearTimeout(ticking);
    if (mic) ticking = setTimeout(draw, 90);
    if (row.hidden) return;
    const paper = $('canvas'),
      box = paper.getBoundingClientRect(),
      sharp = devicePixelRatio || 1,
      pen = paper.getContext('2d');
    if (box.width && paper.width !== Math.round(box.width * sharp)) {
      paper.width = Math.round(box.width * sharp);
      paper.height = Math.round(box.height * sharp);
    }
    if (mic) {
      mic.ears.look();
      item.wave = mic.ears.past;
    }
    const past = item.wave ?? [],
      step = 5,
      many = Math.floor(box.width / step);
    pen.setTransform(sharp, 0, 0, sharp, 0, 0);
    pen.clearRect(0, 0, box.width, box.height);
    pen.fillStyle = mic ? '#7ee8b5' : '#5b6b66';
    for (let i = 0; i < many; i++) {
      const loud = past[past.length - many + i] ?? 0,
        tall = Math.max(2, loud * box.height);
      pen.fillRect(i * step, (box.height - tall) / 2, 3, tall);
    }
    if (mic && s >= MOST.voice) void mic.stop('full');
    else if (mic?.dead()) void mic.stop('cut');
    else if (mic && mic.sofar() > 6 && mic.ears.heard() === false && !item.note) say('We can’t hear you. Is it the right microphone?');
    else if (mic?.ears.heard() && item.note?.startsWith('We can’t hear')) say('');
  }
  function pictures() {
    const row = $('.row');
    if (!row || !now) return;
    const clips = now.parts
      .filter((p) => p.name.startsWith('video-') && p.size)
      .map((part) => {
        const one = made(
          `<span class="clip">${SCREEN}<span></span><button type="button" class="x" data-do="drop" aria-label="Leave this video out">${CROSS}</button></span>`,
        );
        one.children[1].textContent = part.seconds ? clock(part.seconds) : `Video, ${Math.max(1, Math.round(part.size / MB))} MB`;
        one.lastElementChild.dataset.name = part.name;
        return one;
      });
    row.replaceChildren(
      ...clips,
      ...now.parts
        .filter((p) => p.type.startsWith('image/') && now.urls[p.name])
        .map((part) => {
          const one = made(
              `<span class="pic"><button type="button" data-do="drop" aria-label="Leave ${part.name === 'screen' ? 'your screen' : 'this picture'} out">${CROSS}</button></span>`,
            ),
            img = new Image();
          one.firstElementChild.dataset.name = part.name;
          img.src = now.urls[part.name];
          img.alt = '';
          one.title = part.name === 'screen' ? 'Your screen as it was' : '';
          one.prepend(img);
          return one;
        }),
    );
    level();
  }
  /** The letters the app itself is written with here, and whether this is the flat desk. */
  const letterhead = () => {
    const from =
        button() ?? [...document.querySelectorAll('button,p,h1,h2,b,span')].find((el) => el !== host && el.getClientRects().length),
      family = from ? getComputedStyle(from).fontFamily : '';
    host.style.setProperty('--f', `${/^(?:times|serif|"times)/i.test(family) || !family ? '' : `${family},`}system-ui,sans-serif`);
    all.classList.toggle('flat', !phone && Boolean(document.querySelector('.summit')?.getClientRects().length));
  };
  /** `wants`: the question of ours they want to see once more. `back`: a recording that has just ended, in the bubble it was begun in. */
  function open(shot, { wants = null, back = null } = {}) {
    settle();
    bubble = { id: back?.id ?? fresh(), letter: null, from: document.activeElement, shot, wants, sure: false };
    if (back) now = back.item;
    else fill();
    show();
    void bringBack(bubble);
  }
  /**
   * What was not sent comes back, whatever they were asked meanwhile: under its own question while that one waits, or as a message of its own. First the
   * door says who is here now. Without its answer, or once they have begun to write, it waits for the next bubble.
   */
  async function bringBack(of) {
    if (!(await news())) return;
    await lookBack();
    if (bubble !== of || now.at || now.asking) return;
    const asks = letters.find((l) => (of.wants ? l.id === of.wants : !l.seen)) ?? null,
      old = asks ? drafts.find((one) => one.answers === asks.id) : drafts[0],
      letter = asks ?? letters.find((l) => l.id === old?.answers) ?? null;
    bubble.letter = letter;
    now.answers = letter?.id ?? null;
    if (old) {
      now.free?.();
      bubble.shot = null;
      old.answers = letter?.id ?? null;
      drafts = drafts.filter((one) => one !== old);
      now = Object.assign(old, { bubble: bubble.id, urls: old.urls ?? {} });
      void redraw(old);
    }
    if (old || letter || letters.some((l) => l.asks)) show();
  }
  /** Draws the bubble as it is now, with the cursor in it. */
  function show() {
    const { letter } = bubble;
    busy();
    letterhead();
    const waits = !letter && letters.some((l) => l.asks && l.seen);
    sheet.innerHTML = `<div class="ours" hidden></div>
<div class="said" role="log" aria-label="Sent just now"></div>
<div class="box"><textarea rows="2" enterkeyhint="send" maxlength="${MOST.typed}" aria-label="Your feedback"></textarea>
<div class="talk" hidden><canvas aria-hidden="true"></canvas><span class="time"></span><button type="button" class="x" data-do="unsay" aria-label="Leave what you said out">${CROSS}</button></div>
<div class="row"></div></div>
<p class="note" role="status"></p>
<div class="acts"><button type="button" class="mic" data-do="mic" title="Talk" aria-label="Talk">${MIC}</button>${films ? `<button type="button" data-do="film" title="Record your screen and your voice" aria-label="Record your screen and your voice">${SCREEN}</button>` : ''}<label title="Add pictures or a video">${PLUS}<input type="file" accept="image/*,video/*" multiple aria-label="Add pictures or a video"></label><span class="gap"></span><button type="button" class="send" data-do="send" title="${phone ? 'Send' : 'Send (Enter)'}" aria-label="Send">${UP}</button></div>
${films ? '' : `<p class="hint">To show it, record the screen with your ${here} and add the video.</p>`}
${waits ? '<button type="button" class="to" data-do="asked">We asked you something</button>' : ''}`;
    const field = $('textarea');
    field.placeholder = letter?.asks ? 'Your answer' : 'What’s off, or what would you like?';
    if (letter) {
      $('.ours').textContent = letter.words;
      $('.ours').hidden = false;
      letter.seen = true;
      void post('/seen', JSON.stringify({ id: letter.id }), { 'content-type': 'application/json' }, 10_000).catch(() => {});
    }
    field.value = now.typed;
    sheet.hidden = false;
    line.hidden = true;
    mark();
    say(now.note ?? '');
    pictures();
    draw();
    level();
    field.focus({ preventScroll: true });
    field.setSelectionRange(field.value.length, field.value.length);
  }
  /** Pictures of something that was kept are read from this browser again. */
  async function redraw(item) {
    for (const part of whole(item).filter((p) => p.type.startsWith('image/') && !item.urls[p.name])) {
      const [blob] = await store.bits(item.id, part.name);
      if (blob) item.urls[part.name] = URL.createObjectURL(blob);
    }
    if (now === item) pictures();
  }
  function hide() {
    bubble = now = null;
    clearTimeout(ticking);
    sheet.hidden = true;
    sheet.replaceChildren();
    busy();
    mark();
  }
  /** Away it goes. What wasn't sent stands there again the next time. */
  function close(back = false) {
    if (!bubble) return;
    const item = now,
      { from } = bubble;
    if (mic?.item === item) item.talking = mic.stop('closed');
    hide();
    if (back && from?.isConnected && from !== document.body) from.focus?.({ preventScroll: true });
    if (own(item) || item.talking) {
      drafts.unshift(item);
      void save(item);
      told(me ? 'Not sent yet. It’s kept for next time.' : 'Not sent yet. It’s kept while this page is open.', 2_600);
    } else void away(item);
  }
  async function away(item) {
    await item.shot;
    item.free?.();
    for (const url of Object.values(item.urls)) URL.revokeObjectURL(url);
    await store.drop(item.id);
  }
  /** While this page holds the name of one, no other page takes it for forgotten, so nothing is written on in two places. False: another page has it. */
  const locks = navigator.locks;
  const hold = (item) =>
    new Promise((done) => {
      const here_ = (lock) => {
        done(Boolean(lock));
        return lock ? new Promise((free) => (item.free = free)) : null;
      };
      if (locks) locks.request(`beta-tell-${item.id}`, { ifAvailable: true }, here_).catch(() => done(true));
      else done(true);
    });
  const unsent = async () => {
    if (!me) return [];
    const all_ = new Map((await store.all()).map((one) => [one.id, one]));
    for (const one of jotted()) {
      const had = all_.get(one.id);
      if (!had) all_.set(one.id, one);
      else if (had.state === 'draft') had.typed = one.typed;
    }
    return [...all_.values()].filter((one) => one.state === 'draft' && one.me === me);
  };
  /** What was written and not sent, by this page before it was reloaded or by another one. */
  const cutShort = new Set();
  async function lookBack() {
    const whose = me;
    for (const { id } of await unsent()) {
      if (id === now?.id || id === film?.item.id || drafts.some((had) => had.id === id)) continue;
      const mine = { id };
      if (!(await hold(mine))) continue;
      // Another page may have sent it until now.
      const one = (await unsent()).find((still) => still.id === id);
      if (me !== whose || drafts.some((had) => had.id === id)) return mine.free?.();
      if (one?.filming && whole(one).some((p) => p.name.startsWith('video-'))) {
        // The page went away under a recording. It isn't going on, and what there is goes out as it is.
        cutShort.add(id);
        await save(Object.assign(one, { parts: whole(one), state: 'ready', filming: false }));
        mine.free?.();
      } else if (one && own(one)) {
        drafts.push(Object.assign(one, { urls: {}, free: mine.free }));
        if (one.open) void stopped(one);
      } else {
        if (one) await store.drop(id);
        mine.free?.();
      }
    }
  }
  /** Out of this page's hands, and only in the store: it is somebody else's, or another page goes on with it. */
  async function putAway(item) {
    await Promise.all([item.shot, item.talking]);
    await save(item);
    item.free?.();
    item.free = null;
  }
  /** What these hold is this person's. */
  async function named(items) {
    for (const item of items) {
      if (!nameless.delete(item)) continue;
      item.me = me;
      if (item.typed && item.state === 'draft') jot(item);
      if (item.at) await save(item);
    }
  }
  /** Somebody else is signed in. Nothing of the one before stays in sight, and it is theirs when they sign in again. */
  async function change(who, begun) {
    me = who;
    letters = [];
    if (film && !begun.includes(film.item)) void film.stop('somebody else');
    // A bubble that was opened since is already of the one who is here now.
    if (bubble && !begun.includes(now)) close();
    const theirs = drafts.filter((item) => !begun.includes(item));
    drafts = drafts.filter((item) => begun.includes(item));
    if (theirs.length) told('');
    mark();
    for (const item of theirs) {
      for (const url of Object.values(item.urls ?? {})) URL.revokeObjectURL(url);
      await putAway(item);
    }
  }
  /** They go to another page of the app: it has what wasn't sent here. */
  async function handOver() {
    if (onlyHere || !locks) return;
    for (const item of [...drafts]) {
      await Promise.all([item.shot, item.talking]);
      await save(item);
      if (!document.hidden || onlyHere || !drafts.includes(item)) continue;
      drafts = drafts.filter((one) => one !== item);
      item.free?.();
    }
  }

  let quiet = null;
  function told(words, ms = 4_000) {
    clearTimeout(quiet);
    line.textContent = words;
    line.hidden = !words || !sheet.hidden;
    level();
    quiet = setTimeout(() => (line.hidden = true), ms);
  }
  /** How it goes with one that was sent: at its own line, or beside the button once the bubble is closed. */
  const going = (item, words, ok = false) => {
    const at = $(`.said [data-id="${item.id}"] small`);
    if (at) {
      at.textContent = words;
      at.classList.toggle('ok', ok);
    }
    return Boolean(at);
  };
  const rowOf = (item) => {
    const one = made('<div><p></p><small>Sending…</small></div>'),
      s = item.parts.filter((p) => p.name.startsWith('voice')).reduce((sum, p) => sum + (p.seconds ?? 0), 0),
      many = item.parts.filter((p) => p.name.startsWith('photo')).length,
      shown = item.parts.filter((p) => p.name.startsWith('video') && p.size);
    one.dataset.id = item.id;
    one.firstChild.textContent = [
      item.typed.trim(),
      [
        s >= 0.5 && `Voice ${clock(s)}`,
        ...shown.map((p) => (p.seconds ? `Recording ${clock(p.seconds)}` : 'Video')),
        many && `${many} picture${many > 1 ? 's' : ''}`,
      ]
        .filter(Boolean)
        .join(', '),
    ]
      .filter(Boolean)
      .join('\n');
    return one;
  };
  async function send() {
    const item = now;
    if (!item) return;
    if (item.reading) return say('One moment, the video is still being read.');
    const talking = mic?.item === item ? mic.stop('sent') : null;
    if (!own(item) && !talking) return say('Type or say something first.');
    begin(item);
    clearTimeout(item.saving);
    $('.said').append(rowOf(item));
    $('.said').scrollTop = 1e6;
    fill();
    void save(item);
    const field = $('textarea');
    field.value = '';
    field.style.height = '';
    field.placeholder = 'Something else?';
    field.focus({ preventScroll: true });
    say('');
    pictures();
    draw();
    await talking;
    // A picture that is still being drawn comes along; one that never gets ready doesn't hold the words up.
    await Promise.race([item.shot, after(10_000)]);
    item.parts = whole(item);
    item.state = 'ready';
    await save(item);
    item.free?.();
    if (item.answers) letters = letters.filter((l) => l.id !== item.answers);
    mark();
    await out(true);
  }

  async function add(list) {
    const item = now;
    if (!item) return;
    // The list empties itself when the field does.
    const files_ = [...list];
    begin(item);
    for (const file of files_.filter((f) => f.type.startsWith('video/'))) await addVideo(item, file);
    for (const file of files_.filter((f) => f.type.startsWith('image/') || /\.(?:heic|heif)$/i.test(f.name ?? ''))) {
      const has = item.parts.filter((p) => p.name.startsWith('photo-'));
      if (has.length >= MOST.photos) return say(`${MOST.photos} pictures are the most. Send this one, then go on.`);
      if (file.size > MOST.photo) {
        say(`That picture is too big (${Math.round(file.size / 1048576)} MB). 20 MB is the most.`);
        continue;
      }
      const name = `photo-${1 + Math.max(0, ...has.map((p) => Number(p.name.slice(6))))}`,
        type = file.type || 'image/heic';
      item.parts.push({ name, type, size: file.size });
      item.urls[name] = URL.createObjectURL(file);
      if (now === item) pictures();
      await store.put('bits', `${item.id}/${name}/0`, file);
      await save(item);
    }
  }
  /** A video they recorded themselves. It is cut in slices here, so that no line has to carry it at once. */
  async function addVideo(item, file) {
    const words = `${Math.round(file.size / MB)} MB`;
    if (!/^video\/(?:mp4|quicktime|webm|x-matroska)$/.test(file.type.split(';')[0]))
      return say('We can’t read that kind of video. MP4, MOV and WebM work.');
    if (file.size > MOST.video)
      return say(`That video is too big (${words}). ${MOST.video / MB} MB is the most. Cut it, or record a shorter one.`);
    if (item.parts.filter((p) => p.name.startsWith('video-')).length >= 3) return say('Three videos are the most. Send these, then go on.');
    const part = { name: nextOf(item, 'video'), type: file.type, size: 0, pieces: 0 };
    say('One moment, the video is being read…');
    item.reading = (async () => {
      for (let from = 0; from < file.size; from += PIECE.bytes)
        if (
          !(await store.put('bits', bitKey(item.id, part.name, part.pieces++), file.slice(from, from + PIECE.bytes, file.type))) &&
          file.size > 100 * MB
        ) {
          await store.drop(item.id, part.name);
          if (now === item) say(`There is no room on this ${here} for that video. A shorter one works.`);
          return;
        }
      part.size = file.size;
      item.parts.push(part);
    })().catch(() => now === item && say('That video couldn’t be read. Try it again.'));
    await item.reading;
    item.reading = null;
    await save(item);
    if (now !== item) return;
    if (part.size) say('');
    pictures();
  }
  async function leaveOut(item, name) {
    item.parts = item.parts.filter((p) => p.name !== name);
    delete item.urls[name];
    pictures();
    draw();
    await haltAll(item.id, name);
    if (name.startsWith('video-')) void post(`/left?id=${item.id}&name=${name}`, '', {}, 20_000).catch(() => {});
    await store.drop(item.id, name);
    await save(item);
  }

  // ---------------------------------------------------------------- on its way
  const post = (path, body, headers, ms) =>
    fetch(AT + path, {
      method: 'POST',
      credentials: 'same-origin',
      redirect: 'manual',
      cache: 'no-store',
      headers,
      body,
      signal: AbortSignal.timeout(ms),
    });
  const about = (item) => {
    const { id, bubble: of, at, typed, page, errors: went, answers, parts } = item;
    return JSON.stringify({
      id,
      bubble: of,
      me: item.me,
      at,
      now: Date.now(),
      typed,
      page,
      errors: went,
      answers,
      parts: parts.map(({ name, type, size, at: from, ended, seconds: long, pieces, gone, rooms, points }) => ({
        name,
        type,
        size,
        at: from,
        ended,
        seconds: long,
        pieces,
        gone,
        rooms,
        points,
      })),
    });
  };
  const piece = async (item, part, n, blob) => {
    const r = await post(
      `/part?id=${item.id}&name=${part.name}&n=${n}&me=${item.me ?? ''}`,
      blob,
      { 'content-type': part.type },
      60_000 + blob.size / 10,
    );
    if (!r.ok) throw Object.assign(new Error('piece'), { status: r.status });
    await store.dropBit(item.id, part.name, n);
  };
  const LATER = `Not sent yet. It’s kept on this ${here} and goes out by itself.`;
  /** True: it has arrived. A string: it never will, and why. False: later. */
  async function deliver(item) {
    await haltAll(item.id);
    for (let n = 0; n < 3; n++) {
      const r = await post('/send', about(item), { 'content-type': 'application/json' }, 30_000);
      if (r.ok) return true;
      if (r.type === 'opaqueredirect' || r.status === 401) return null;
      if (r.status === 409) {
        const { missing = [] } = await r.json();
        for (const [i, name] of missing.entries()) {
          const [, video, n] = /^(video-\d+)\/(\d+)$/.exec(name) ?? [];
          if (video) {
            const part = item.parts.find((p) => p.name === video),
              blob = await store.bit(item.id, video, n);
            if (missing.length > 3) going(item, `Sending, ${Math.round((i / missing.length) * 100)}%`);
            if (!blob) {
              (part.gone ??= []).push(Number(n));
              item.errors.push({ at: Date.now(), words: `Piece ${Number(n) + 1} of ${video} was no longer on the ${here}` });
              continue;
            }
            const no = await piece(item, part, n, blob).then(
              () => 0,
              (e) => e.status ?? 1,
            );
            if (no) return no === 507 ? 'full' : no === 413 ? 'refused' : false;
            continue;
          }
          const part = item.parts.find((p) => p.name === name),
            blob = new Blob(await store.bits(item.id, name), { type: part?.type });
          if (!part || !blob.size) {
            item.parts = item.parts.filter((p) => p !== part);
            item.errors.push({ at: Date.now(), words: `${name} was no longer on the ${here}` });
            continue;
          }
          part.size = blob.size;
          const up = await post(
            `/part?id=${item.id}&name=${name}&me=${item.me ?? ''}`,
            blob,
            { 'content-type': part.type },
            60_000 + blob.size / 10,
          );
          if (up.status === 413) item.parts = item.parts.filter((p) => p !== part);
          else if (!up.ok) return up.status === 507 ? 'full' : false;
        }
        continue;
      }
      // Somebody else is signed in by now.
      if (r.status === 403) void news();
      if (r.status === 507) return 'full';
      if (r.status === 400 || r.status === 413) return 'refused';
      return false;
    }
    return false;
  }
  let again = null,
    tries = 0;
  async function out(watched = false) {
    clearTimeout(again);
    let last = null;
    if ((!me || nameless.size) && !(await news()) && !me) {
      again = setTimeout(out, Math.min(60_000, 4_000 * 2 ** tries++));
      if (watched) for (const item of nameless) going(item, 'Not sent yet. Keep this page open, and it goes out by itself.');
      return;
    }
    const one = async () => {
      const whose = me,
        ready = (await store.all()).filter((item) => item.state === 'ready' && item.me === me);
      let went = 0,
        why = '';
      for (const item of ready) {
        if (me !== whose) break;
        const got = await deliver(item).catch(() => false);
        last = item;
        if (got === true) {
          await store.drop(item.id);
          // Somebody who has closed the bubble meanwhile still learns that it arrived.
          if (cutShort.delete(item.id)) told('The recording ended when the page closed. What you showed until then is sent.', 8_000);
          else if (!going(item, 'Sent', true)) told('Sent.', 2_500);
          went++;
          continue;
        }
        why = got === null ? 'door' : got || 'later';
        if (got !== 'refused') break;
        item.state = 'refused';
        await save(item);
        if (!going(item, 'This one couldn’t be taken. Please say it again.'))
          told('That one couldn’t be taken. Please say it again.', 8_000);
      }
      return { went, why, left: ready.length - went };
    };
    const got = locks ? await locks.request('beta-tell-out', one).catch(one) : await one();
    if (got.left && got.why !== 'refused') {
      again = setTimeout(out, Math.min(60_000, 4_000 * 2 ** tries++));
      const words =
        got.why === 'door'
          ? 'Your sign-in to the beta ran out. Reload the page, and it goes out.'
          : got.why === 'full'
            ? `There’s no room for it right now. It’s kept on this ${here}.`
            : onlyHere
              ? 'Not sent yet. Keep this page open, and it goes out by itself.'
              : LATER;
      if (!going(last, words) && watched) told(words, 8_000);
    } else {
      tries = 0;
      if (got.went) void news();
    }
  }
  async function askDoor() {
    if (document.hidden) return false;
    const begun = [...nameless],
      shown = bubble;
    let said = null;
    try {
      const r = await fetch(AT, { cache: 'no-store', credentials: 'same-origin', redirect: 'manual', signal: AbortSignal.timeout(10_000) });
      said = r.ok ? await r.json() : null;
    } catch {}
    const first = !me,
      other = said?.me && said.me !== me;
    if (other && !first) await change(said.me, begun);
    else if (other) me = said.me;
    // No line, no answer: nobody else can have signed in without one either.
    if (!me) return false;
    if (shown) shown.sure = true;
    await named(begun);
    if (!said?.me) return false;
    if (other) {
      await lookBack();
      void out();
    }
    letters = said.letters.map((l) => ({ ...l, seen: l.seen || letters.some((had) => had.id === l.id && had.seen) }));
    mark();
    return true;
  }
  let asked = Promise.resolve();
  /** True: the door has said who is here now, and what we have asked them. Each call gets an answer that is younger than itself. */
  const news = () => (asked = asked.then(askDoor).catch(() => false));

  // ---------------------------------------------------------------- what is pressed
  let shotNow = null;
  const toggle = (shot) => (film ? void film.stop('by hand') : bubble ? close(true) : open(shot));
  const DO = {
    mic: () => {
      if (mic) return mic.stop('by hand');
      now.note = '';
      return listen(now);
    },
    unsay: async () => {
      const item = now;
      for (const part of item.parts.filter((p) => p.name.startsWith('voice'))) await leaveOut(item, part.name);
    },
    film: () => {
      now.note = '';
      return shoot(now);
    },
    cut: () => film?.stop('by hand'),
    send,
    drop: (el) => leaveOut(now, el.dataset.name),
    asked: () => {
      const letter = letters.find((l) => l.asks && l.seen);
      close();
      open(null, { wants: letter?.id });
    },
  };
  /** The app hears nothing of what happens in here: a letter typed here must never be a key of the desk, and its open lists stay open. */
  const mineAlone = (e) => {
    if (e.type === 'keydown' && isKey(e)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) toggle(bubble || film ? null : copied());
      return;
    }
    const path = e.composedPath(),
      theirs = path.find((one) => one.dataset?.tell !== undefined && one !== host);
    if (theirs) {
      e.stopImmediatePropagation();
      if (e.type === 'pointerdown') shotNow = bubble || film ? null : copied();
      // The cursor stays where it was until the bubble has it, and comes back there.
      else if (e.type === 'mousedown') e.preventDefault();
      else if (e.type === 'pointerover') theirs.title = phone ? '' : `Feedback (${KEY})`;
      else if (e.type === 'click') {
        const shot = shotNow ?? (bubble || film ? null : copied());
        shotNow = null;
        toggle(shot);
      }
      return;
    }
    if (!path.includes(host)) {
      if (!bubble) return;
      if (e.type === 'pointerdown') close();
      else if ((e.type === 'dragover' || e.type === 'drop') && [...(e.dataTransfer?.types ?? [])].includes('Files')) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (e.type === 'drop') void add(e.dataTransfer.files);
      }
      return;
    }
    e.stopImmediatePropagation();
    const el = path[0],
      pressed = path.find((one) => one.dataset?.do && one !== host);
    switch (e.type) {
      case 'mousedown':
        // The cursor stays in the field whatever is pressed around it.
        if (el !== $('textarea')) e.preventDefault();
        break;
      case 'click':
        if (pressed) void DO[pressed.dataset.do](pressed);
        break;
      case 'input':
        if (el.localName !== 'textarea' || !now) break;
        now.typed = el.value;
        begin(now);
        jot(now);
        if (!CSS.supports('field-sizing', 'content')) {
          el.style.height = 'auto';
          el.style.height = `${el.scrollHeight}px`;
        }
        if (now.note) say('');
        clearTimeout(now.saving);
        now.saving = setTimeout((item) => item.state === 'draft' && save(item), 300, now);
        level();
        break;
      case 'paste':
        if (e.clipboardData?.files.length) {
          e.preventDefault();
          void add(e.clipboardData.files);
        }
        break;
      case 'dragover':
      case 'drop':
        e.preventDefault();
        if (e.type === 'drop') void add(e.dataTransfer.files);
        break;
      case 'keydown':
        if (e.isComposing || e.keyCode === 229) break;
        if (e.key === 'Escape') {
          e.preventDefault();
          close(true);
        } else if (e.key === 'Enter' && !e.shiftKey && el.localName === 'textarea') {
          e.preventDefault();
          if (!e.repeat) void send();
        }
        break;
      default:
    }
  };
  // This one never leaves the bubble's own corner of the page, so it is heard in there.
  shade.addEventListener('change', (e) => {
    const el = e.target;
    if (el.type !== 'file') return;
    void add(el.files);
    el.value = '';
    // On a phone the picker takes the microphone away. It comes back by itself.
    if (now?.cut) {
      now.cut = false;
      void listen(now);
    }
  });
  for (const type of [
    'pointerdown',
    'pointermove',
    'pointerup',
    'pointercancel',
    'pointerover',
    'mousedown',
    'mouseup',
    'mousemove',
    'mouseover',
    'click',
    'dblclick',
    'auxclick',
    'contextmenu',
    'touchstart',
    'touchmove',
    'touchend',
    'wheel',
    'keydown',
    'keyup',
    'keypress',
    'beforeinput',
    'input',
    'paste',
    'copy',
    'cut',
    'drop',
    'dragover',
    'dragenter',
    'focusin',
  ])
    addEventListener(type, mineAlone, { capture: true, passive: false });

  // ---------------------------------------------------------------- and on it goes
  const start = async () => {
    wear(document, marks.textContent);
    host.setAttribute('popover', 'manual');
    settle();
    mark();
    setInterval(() => !document.hidden && settle(), 1_200);
    addEventListener('resize', level);
    window.visualViewport?.addEventListener('resize', level);
    window.visualViewport?.addEventListener('scroll', level);
    document.addEventListener('fullscreenchange', settle);
    document.addEventListener('close', () => queueMicrotask(settle), true);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        mic?.flush();
        film?.flush();
        if (now?.at) void save(now);
        void handOver();
        return;
      }
      if (mic?.dead()) void mic.stop('cut');
      void news();
      void out();
    });
    addEventListener('pagehide', () => (mic?.flush(), film?.flush()));
    addEventListener('online', () => ((tries = 0), void out(true)));
    // What waits in this browser shows without a line.
    void out();
    setInterval(news, 60_000);
  };
  if (document.body) void start();
  else addEventListener('DOMContentLoaded', () => void start(), { once: true });
})();
