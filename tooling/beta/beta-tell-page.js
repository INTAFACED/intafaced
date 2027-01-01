/**
 * "Tell us" on the beta: one small button at the edge of every screen. Press, talk or type, Send. beta-front.mjs puts this file into the page and
 * beta-tell.mjs keeps what comes; the product itself has none of it.
 *
 * The screen is copied before the sheet opens. Everything is written down in this browser as it is said, so a lock, another app or a closed page loses
 * nothing, and "Sent" stands there only once the beta's machine has it all.
 */
(() => {
  'use strict';
  if (window.top !== window || document.getElementById('beta-tell')) return;

  const AT = '/__beta/tell';
  const MOST = { voice: 10 * 60, photo: 20 * 1024 * 1024, photos: 10, typed: 20_000 };
  const TYPES = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'];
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
    async drop(id, name = '') {
      const from = name ? `${id}/${name}/` : `${id}/`;
      for (const key of inside(id, memory.bits)) if (key.startsWith(from)) memory.bits.delete(key);
      await inBase('bits', 'readwrite', (s) => s.delete(IDBKeyRange.bound(from, `${from}\uffff`))).catch(() => {});
      if (name) return;
      memory.said.delete(id);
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
  const SECRET = 'code,.y-setup svg,.y-codes,input[type=password],input[autocomplete="one-time-code"]';
  const SECRET_NAME = /pass(?:word|code|phrase)|pwd|code|otp|pin|secret|seed|mnemonic|phrase|proof|also/i;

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
      if (sheet.disabled) continue;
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
  const MIC =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>';
  const CROSS = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>';
  const PLUS = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
  shade.innerHTML = `<style>
:host{all:initial;position:fixed;inset:0;width:auto;height:auto;margin:0;padding:0;border:0;background:none;overflow:visible;pointer-events:none;z-index:2147483000;color:#eef4f1;font:400 13px/1.4 var(--f);-webkit-font-smoothing:antialiased;color-scheme:dark}
*{box-sizing:border-box}[hidden]{display:none!important}
svg{width:15px;height:15px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;display:block}
button,label,textarea{font:inherit;color:inherit;margin:0;pointer-events:auto;-webkit-tap-highlight-color:transparent}
button,label{cursor:pointer;touch-action:manipulation}
:focus{outline:none}:focus-visible{outline:2px solid #dfeae6;outline-offset:2px}
.tab{position:absolute;right:0;width:var(--hit);height:52px;padding:0;border:0;background:none;touch-action:none;user-select:none;-webkit-user-select:none}
.tab i{position:absolute;right:0;top:3px;bottom:3px;width:var(--wide);display:grid;place-items:center;border:1px solid #ffffff52;border-right:0;border-radius:5px 0 0 5px;background:linear-gradient(#333b39f5,#1c2220f5);box-shadow:0 2px 12px #0009;color:#f1f6f4;transition:width .14s,background .14s}
.tab svg{width:11px;height:11px}
.tab{transition:opacity .12s}.tab.away,.tab.typing,.tab[aria-expanded=true]{opacity:0;pointer-events:none;visibility:hidden}.tab.thin svg{display:none}
.tab:active i,.tab.held i{width:calc(var(--wide) + 5px);background:#2c3432}
@media (hover:hover){.tab:hover i{width:26px;background:#2c3432;color:#fff}.tab:hover svg{width:14px;height:14px}}
.tab.on i{background:linear-gradient(#8cf0c0,#57cf98);border-color:#b6f7d6;color:#06130d;box-shadow:0 0 0 1px #06130d,0 0 calc(4px + 16px*var(--loud,0)) #7ee8b5cc}
.tab.on:hover i{background:#8cf0c0;color:#06130d}
.dot{position:absolute;right:calc(var(--wide) - 4px);top:0;width:8px;height:8px;border-radius:50%;background:#7ee8b5;box-shadow:0 0 0 2px #0b0f0e}
.sheet{position:absolute;pointer-events:auto;width:340px;right:12px;padding:12px;border-radius:9px;border:1px solid #ffffff2e;background:linear-gradient(#1a201ff5,#0c100ff7);box-shadow:0 18px 60px #000c,inset 0 1px 0 #ffffff12;-webkit-backdrop-filter:blur(20px);backdrop-filter:blur(20px)}
.phone .sheet{left:8px;right:8px;width:auto;padding:14px;font-size:14px}
.top{display:flex;align-items:center;gap:8px}.top b{flex:1;font-weight:600}
.time{color:#9fb0aa;font-variant-numeric:tabular-nums}
.x{width:28px;height:28px;margin:-6px -6px -6px 0;padding:0;display:grid;place-items:center;border:0;background:none;color:#9fb0aa}
.phone .x{width:44px;height:44px;margin:-12px -12px -12px 0}
.x:hover{color:#fff}
.ours{margin:10px 0 0;padding:9px 10px;border-radius:6px;background:#ffffff0d;border-left:2px solid #7ee8b5;white-space:pre-wrap;overflow-wrap:anywhere}
.ours .to{display:block;margin:6px 0 0;padding:0;border:0;background:none;color:#9fb0aa;text-decoration:underline;text-underline-offset:3px;min-height:24px}.ours .to.on{color:#7ee8b5;text-decoration:none}
.ours small{display:block;color:#9fb0aa;font-size:12px;margin-bottom:3px}
.talk{display:flex;align-items:center;gap:10px;margin:10px 0 0}
.mic{flex:none;width:34px;height:34px;padding:0;display:grid;place-items:center;border-radius:7px;border:1px solid #ffffff2e;background:#ffffff0a;color:#9fb0aa}
.phone .mic{width:44px;height:44px}
.mic.on{color:#7ee8b5;border-color:#7ee8b599;background:#7ee8b51a}
canvas{flex:1;min-width:0;height:34px}
.note{margin:8px 0 0;color:#c4d0cc}.note:empty{display:none}
.row{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:10px 0 0;color:#9fb0aa;font-size:12px}
.pic{position:relative;height:56px;min-width:26px;border-radius:5px;border:1px solid #ffffff2e;background:#ffffff0a;overflow:hidden}
.pic img{height:100%;max-width:104px;display:block;object-fit:cover}
.pic button{position:absolute;inset:0;width:100%;padding:0;border:0;background:#0009;color:#fff;display:grid;place-items:center;opacity:0}
.pic button:hover,.pic button:focus-visible{opacity:1}
.phone .pic button{opacity:1;background:none;place-items:start end}.phone .pic svg{width:16px;height:16px;padding:2px;background:#000b;border-radius:0 0 0 4px}
.add{height:56px;width:36px;display:grid;place-items:center;border-radius:5px;border:1px dashed #ffffff4d;color:#c4d0cc;position:relative}
.phone .add{width:46px}
.add:hover{color:#fff;border-color:#ffffff80}
.add input{position:absolute;inset:0;opacity:0;width:100%;height:100%;cursor:pointer;font-size:0}
.add:focus-within{outline:2px solid #dfeae6;outline-offset:2px}
textarea{display:block;width:100%;margin:10px 0 0;padding:8px 10px;min-height:36px;max-height:40vh;resize:none;border-radius:6px;border:1px solid #ffffff24;background:#0006;field-sizing:content}
.phone textarea{font-size:16px;min-height:44px}
textarea:focus-visible{outline:none;border-color:#ffffff66}
textarea::placeholder{color:#8b9994;opacity:1}
.acts{display:flex;gap:8px;margin:10px 0 0}
.send,.other{flex:1;min-height:36px;padding:0 12px;border-radius:6px;font-weight:600;border:1px solid #dfeae6a6;background:linear-gradient(#39413f,#242a28)}
.other{border-color:#ffffff2e;background:#ffffff0a;font-weight:500}
.phone .send,.phone .other{min-height:46px}
.send:hover,.other:hover{background:linear-gradient(#454e4b,#2d3432)}
.line{position:absolute;right:calc(var(--wide) + 10px);max-width:min(300px,calc(100vw - 50px));margin:0;padding:8px 12px;border-radius:7px;border:1px solid #ffffff2e;background:#141918f7;box-shadow:0 8px 30px #000a;pointer-events:auto}
.line button{border:0;background:none;padding:4px 0 4px 10px;font-weight:600;text-decoration:underline;text-underline-offset:3px}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}
</style>
<button type="button" class="tab" data-do="tab" aria-label="Tell us"><i>${MIC}</i><span class="dot" hidden></span></button>
<div class="sheet" role="dialog" aria-label="Tell us" hidden></div>
<p class="line" role="status" hidden></p>`;
  const $ = (q) => shade.querySelector(q);
  const tab = $('.tab'),
    sheet = $('.sheet'),
    line = $('.line');
  sheet.classList.toggle('phone', phone);
  const wrap = document.createElement('div');
  wrap.className = phone ? 'phone' : 'desk';
  wrap.append(sheet);
  shade.append(wrap);
  const made = (html) => {
    const t = document.createElement('template');
    t.innerHTML = html;
    return t.content.firstElementChild;
  };

  // ---------------------------------------------------------------- where it stands
  const PRESSED =
    'button,a[href],input,select,textarea,summary,label,[role=button],[role=tab],[role=slider],[role=menuitem],[role=option],[role=switch],[role=checkbox],[role=separator],[contenteditable=true]';
  const NEAR = 'beta-tell-place';
  const TALL = 52;
  const WIDE = phone ? 15 : 14;
  let y = null;
  const wantedY = () => Math.round((Number(kept(NEAR)) || 0.53) * innerHeight);
  const held = (at) => Math.max(8, Math.min(innerHeight - TALL - 8, at));
  /** What lies under the last `wide` points of the screen beside the button. */
  const under = (top, wide) => {
    const found = new Set();
    for (const x of [innerWidth - 2, innerWidth - wide + 1])
      for (let down = 4; down < TALL; down += 9) {
        const el = document.elementsFromPoint(x, top + down).find((one) => one !== host);
        if (el) found.add(el);
      }
    return found;
  };
  const written = document.createRange();
  const hasWords = (el, top) =>
    [...el.childNodes].some((node) => {
      if (node.nodeType !== 3 || !node.data.trim()) return false;
      written.selectNodeContents(node);
      return [...written.getClientRects()].some(
        (r) => r.right > innerWidth - WIDE && r.left < innerWidth && r.bottom > top + 3 && r.top < top + TALL - 3,
      );
    });
  const FREE = 0.09;
  /** What it would take away here: a word or a number, or something to press. A row as wide as the screen can still be pressed beside it. */
  const covers = (top) => {
    let worst = 0;
    for (const el of under(top, WIDE)) {
      const part = el.closest(PRESSED),
        box = part?.getBoundingClientRect(),
        share = box?.width ? (Math.min(box.right, innerWidth) - Math.max(box.left, innerWidth - WIDE)) / box.width : 0;
      // Numbers may be drawn at the edge of a chart.
      worst = Math.max(worst, share > FREE ? 1 + share : share, hasWords(el, top) ? 1 : 0, el.localName === 'canvas' ? 0.3 : 0);
    }
    return worst;
  };
  let searched = { at: -1e9, bad: -1 };
  const stand = (again = false) => {
    if (!host.isConnected || drag || !sheet.hidden) return;
    const want = held(wantedY());
    let best = again || y === null ? want : held(y),
      bad = covers(best);
    // Where no place is free, looking again every second would only cost the desk time.
    if (bad > FREE && (again || bad !== searched.bad || performance.now() - searched.at > 10_000)) {
      for (let off = 12; bad > FREE && off < innerHeight; off += 12)
        for (const at of [want - off, want + off]) {
          if (at !== held(at) || bad <= FREE) continue;
          const now = covers(at);
          if (now < bad) [best, bad] = [at, now];
        }
      searched = { at: performance.now(), bad };
    }
    if (best !== y) {
      y = best;
      tab.style.top = `${y}px`;
    }
    const thin = bad >= 1;
    tab.classList.toggle('thin', thin);
    host.style.setProperty('--wide', thin ? '7px' : `${WIDE}px`);
    // A finger gets more room than it sees, but never over something of the app.
    host.style.setProperty(
      '--hit',
      phone && !thin && ![...under(y, 30)].some((el) => el.closest(PRESSED)) ? '30px' : thin ? '7px' : `${WIDE}px`,
    );
    level();
  };
  /** While what lies under it moves, it isn't there: nothing is covered on the way, and a finger that scrolls never meets it. */
  let back = null,
    moving = -1e9;
  const leave = (e) => {
    const el = e.target === document ? document.documentElement : e.target,
      by = performance.now();
    if (by - moving > 1_500 || !el?.getBoundingClientRect) return;
    const box = el.getBoundingClientRect();
    if (el !== document.documentElement && (box.right < innerWidth - WIDE || box.bottom < y || box.top > y + TALL)) return;
    moving = by;
    tab.classList.add('away');
    clearTimeout(back);
    back = setTimeout(() => {
      stand();
      tab.classList.remove('away');
    }, 450);
  };
  /** How much of the screen a phone's keyboard takes. */
  const keyboard = () => {
    const seen = window.visualViewport;
    return phone && seen ? Math.max(0, innerHeight - seen.height * seen.scale - seen.offsetTop) : 0;
  };
  /** The sheet beside the button on a computer, at the lower edge of a phone, over its keyboard. */
  const level = () => {
    line.style.top = `${held(y ?? 0) + 8}px`;
    // Whoever types a size has no use for it, and the keyboard pushes everything else together.
    tab.classList.toggle('typing', keyboard() > 120);
    if (sheet.hidden) return;
    if (phone) {
      const lost = keyboard();
      sheet.style.bottom = lost > 60 ? `${lost + 8}px` : 'calc(env(safe-area-inset-bottom, 0px) + 8px)';
    } else sheet.style.top = `${Math.max(8, Math.min(innerHeight - sheet.offsetHeight - 8, (y ?? 0) - 40))}px`;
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
  };
  const opens = window.HTMLDialogElement?.prototype;
  if (opens?.showModal) {
    const was = opens.showModal;
    opens.showModal = function (...given) {
      const got = was.apply(this, given);
      modals.push(this);
      queueMicrotask(() => (settle(), stand()));
      return got;
    };
  }

  // ---------------------------------------------------------------- one message
  let now = null; // the one that is being said
  let me = kept('beta-tell-me');
  let letters = [];
  const save = (item) => {
    const { id, me: whose, state, at, typed, parts, answers, page, errors: went } = item;
    return store.put('said', id, { id, me: whose, state, at, typed, parts, answers, page, errors: went });
  };
  const whole = (item) => item.parts.filter((p) => p.size > 0);
  /** The one that is running has written down its own length up to the last piece, so it is counted by the clock alone. */
  const seconds = (item) =>
    item.parts.reduce((sum, p) => sum + (p === mic?.part ? 0 : (p.seconds ?? 0)), 0) + (mic?.item === item ? mic.sofar() : 0);
  const busy = () => (now ? (host.dataset.busy = '') : delete host.dataset.busy);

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
    // They sent it, or closed the sheet, while the browser was still asking.
    if (now !== item || !track) return stream.getTracks().forEach((t) => t.stop());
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
      const key = `${item.id}/${part.name}/${String(bit++).padStart(5, '0')}`;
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
        else if (why === 'by hand') say('');
        if (folded()) {
          told(why === 'cut' ? 'It was cut off.' : 'That’s ten minutes.', { do: 'tab', words: 'Send what you said' }, 20_000);
          listening();
        }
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
      if (why === 'nothing') {
        item.parts = item.parts.filter((p) => p !== part);
        await store.drop(item.id, part.name);
      }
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

  // ---- the sheet
  let ticking = null;
  function say(words) {
    if (now) now.note = words;
    const p = $('.note');
    if (p) p.textContent = words;
    level();
  }
  function draw() {
    const item = now;
    if (!item) return;
    const time = $('.time'),
      button = $('.mic');
    if (!time) return;
    const s = seconds(item);
    if (folded()) {
      mic?.ears.look();
      host.style.setProperty('--loud', String(Math.min(1, mic?.ears.past.at(-1) ?? 0)));
      const words = mic ? `Listening, ${clock(s)}. Press to finish` : 'Press to send what you said';
      if (tab.title !== words) tab.title = words;
      tab.setAttribute('aria-label', words);
      if (mic && s >= MOST.voice) void mic.stop('full');
      else if (mic?.dead()) void mic.stop('cut');
      return;
    }
    time.textContent = s >= 0.5 || mic ? clock(s) : '';
    button.classList.toggle('on', Boolean(mic));
    button.setAttribute('aria-label', mic ? 'Stop the microphone' : s ? 'Go on talking' : 'Talk');
    const paper = $('canvas'),
      box = paper.getBoundingClientRect(),
      sharp = devicePixelRatio || 1,
      pen = paper.getContext('2d');
    if (box.width && paper.width !== Math.round(box.width * sharp)) {
      paper.width = Math.round(box.width * sharp);
      paper.height = Math.round(box.height * sharp);
    }
    if (mic) mic.ears.look();
    if (mic) item.wave = mic.ears.past;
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
    row.querySelectorAll('.pic').forEach((one) => one.remove());
    const add = $('.add');
    for (const part of now.parts.filter((p) => p.type?.startsWith('image/') || p.making)) {
      const one = made(
        `<span class="pic"><button type="button" data-do="drop" aria-label="Leave this picture out">${CROSS}</button></span>`,
      );
      one.firstElementChild.dataset.name = part.name;
      const url = now.urls?.[part.name];
      if (url) {
        const img = new Image();
        img.src = url;
        img.alt = '';
        one.prepend(img);
      }
      add.before(one);
    }
    $('.whose').textContent = now.parts.some((p) => p.name === 'screen')
      ? 'Your screen. Add pictures if you like.'
      : 'Add pictures if you like.';
  }
  /** They go on trading and think aloud: the sheet is away, the microphone isn't, and the button says so. */
  const folded = () => Boolean(now) && sheet.hidden;
  const listening = () => {
    tab.classList.toggle('on', folded() && Boolean(mic));
    dots();
  };
  const fold = () => {
    sheet.hidden = true;
    tab.setAttribute('aria-expanded', 'false');
    stand();
    listening();
    told('Go on. We’re listening.', null, 3_000);
  };
  const unfold = () => {
    sheet.hidden = false;
    line.hidden = true;
    tab.setAttribute('aria-expanded', 'true');
    tab.removeAttribute('title');
    listening();
    level();
    draw();
    $('.send').focus({ preventScroll: true });
  };
  /** The letters the app itself is written with here. The page around it names none. */
  const letterhead = () => {
    const from = [...document.querySelectorAll('button,p,h1,h2,b,span')].find((el) => el !== host && el.getClientRects().length),
      family = from ? getComputedStyle(from).fontFamily : '';
    host.style.setProperty('--f', `${/^(?:times|serif|"times)/i.test(family) || !family ? '' : `${family},`}system-ui,sans-serif`);
  };
  const show = (html) => {
    letterhead();
    sheet.innerHTML = html;
    sheet.hidden = false;
    line.hidden = true;
    tab.setAttribute('aria-expanded', 'true');
    level();
  };
  const top_ = (title) =>
    `<div class="top"><b>${title}</b><span class="time"></span><button type="button" class="x" data-do="close" aria-label="Close">${CROSS}</button></div>`;

  function open(shot, answers = null) {
    const item = {
      id: fresh(),
      me,
      state: 'draft',
      at: Date.now(),
      typed: '',
      parts: [],
      urls: {},
      answers: answers?.id ?? null,
      page: {
        where: location.pathname + location.search,
        title: document.title.slice(0, 120),
        screen: `${innerWidth}×${innerHeight} @${Math.round((devicePixelRatio || 1) * 100) / 100}`,
        touch: phone,
        installed: Boolean(navigator.standalone || matchMedia('(display-mode: standalone)').matches),
        language: navigator.language,
        zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        net: navigator.onLine === false ? 'offline' : (navigator.connection?.effectiveType ?? ''),
        since: Math.round(performance.now() / 1000),
      },
      errors: errors.slice(),
    };
    now = item;
    hold(item);
    busy();
    // The recorder marks the moment on its tape, and hands over what was pressed until now.
    dispatchEvent(new CustomEvent('intafaced:told', { detail: item.id }));
    if (shot) {
      const part = { name: 'screen', type: 'image/webp', size: 0, making: true };
      item.parts.push(part);
      item.shot = picture(shot)
        .then(async (blob) => {
          if (!blob || !item.parts.includes(part)) return;
          Object.assign(part, { type: blob.type, size: blob.size });
          await store.put('bits', `${item.id}/screen/0`, blob);
          item.urls.screen = URL.createObjectURL(blob);
        })
        .catch((e) => {
          item.parts = item.parts.filter((p) => p !== part);
          item.errors.push({ at: Date.now(), words: `The picture of the screen failed: ${e?.message}` });
          if (now === item)
            say(
              phone
                ? 'Your screen didn’t come along. A screenshot of yours helps.'
                : 'Your screen didn’t come along. You can paste a screenshot.',
            );
        })
        .then(() => {
          delete part.making;
          if (now === item) pictures();
          return save(item);
        });
    }
    form(answers);
    void save(item);
    void listen(item);
  }
  function form(letter) {
    show(`${top_('Say it however it comes out')}
<div class="ours" hidden></div>
<div class="talk"><button type="button" class="mic" data-do="mic" aria-label="Talk">${MIC}</button><canvas aria-hidden="true"></canvas></div>
<p class="note" role="status"></p>
<div class="row"><label class="add" aria-label="Add pictures">${PLUS}<input type="file" accept="image/*" multiple tabindex="0" aria-label="Add pictures"></label><span class="whose"></span></div>
<textarea rows="1" maxlength="${MOST.typed}" placeholder="Or type it${phone ? '' : ', or paste a screenshot'}" aria-label="Or type it"></textarea>
<div class="acts">${phone ? '' : '<button type="button" class="other" data-do="trade">Talk while I trade</button>'}<button type="button" class="send" data-do="send">Send</button></div>`);
    if (letter) {
      const ours = $('.ours');
      ours.textContent = letter.words;
      ours.hidden = false;
    } else {
      // Read, and not answered yet: it stays in reach without standing in the way.
      const open_ = letters.find((l) => l.asks && l.seen);
      if (open_) {
        const ours = $('.ours');
        ours.textContent = open_.words;
        ours.append(made('<button type="button" class="to" data-do="this-answers">This answers it</button>'));
        ours.hidden = false;
      }
    }
    $('textarea').value = now.typed;
    say(now.note ?? '');
    pictures();
    draw();
    clearInterval(ticking);
    ticking = setInterval(draw, 90);
    if (!phone) $('textarea').focus({ preventScroll: true });
  }
  const shut = () => {
    clearInterval(ticking);
    for (const url of Object.values(now?.urls ?? {})) URL.revokeObjectURL(url);
    now = null;
    waiting = null;
    sheet.hidden = true;
    sheet.innerHTML = '';
    tab.setAttribute('aria-expanded', 'false');
    tab.classList.remove('on');
    tab.removeAttribute('title');
    busy();
  };
  /** Somebody who comes back finds what they hadn't sent. While this page holds the name of one, no other page takes it for forgotten. */
  const locks = navigator.locks;
  const hold = (item) => {
    void locks?.request(`beta-tell-${item.id}`, () => new Promise((free) => (item.free = free))).catch(() => {});
  };
  let forgotten = [];
  async function lookBack() {
    const drafts = (await store.all()).filter((one) => one.state === 'draft' && one.id !== now?.id && (!one.me || !me || one.me === me));
    if (!drafts.length) return ((forgotten = []), dots());
    const open_ = new Set(((await locks?.query())?.held ?? []).map((l) => l.name));
    forgotten = [];
    for (const one of drafts) {
      if (open_.has(`beta-tell-${one.id}`)) continue;
      if (whole(one).some((p) => p.name !== 'screen') || one.typed.trim()) forgotten.push(one);
      else await store.drop(one.id);
    }
    dots();
  }
  let waiting = null; // a letter or something forgotten that stands in the sheet instead
  function offer(shot) {
    const old = forgotten[0],
      letter = letters.find((l) => !l.seen);
    waiting = { shot, old, letter };
    if (old) {
      const s = seconds(old);
      show(`${top_('You weren’t finished')}<p class="note">${s >= 1 ? `The ${clock(s)} you said` : 'What you wrote'} before is still here.</p>
<div class="acts"><button type="button" class="other" data-do="forget">Throw it away</button><button type="button" class="send" data-do="send-old">Send it</button></div>`);
    } else {
      show(`${top_('For you')}<div class="ours"></div>
<div class="acts"><button type="button" class="other" data-do="new">Something else</button><button type="button" class="send" data-do="${letter.asks ? 'answer' : 'close'}">${letter.asks ? 'Answer' : 'OK'}</button></div>`);
      const ours = $('.ours');
      ours.textContent = letter.words;
      if (letter.you) {
        const small = document.createElement('small');
        small.textContent = `You said: “${letter.you}”`;
        ours.prepend(small);
      }
      letter.seen = true;
      void fetch(`${AT}/seen`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: letter.id }),
      }).catch(() => {});
      dots();
    }
    level();
    sheet.querySelector('.send').focus({ preventScroll: true });
  }
  const dots = () => {
    const news = letters.some((l) => !l.seen) || forgotten.length > 0 || (folded() && !mic);
    $('.dot').hidden = !news;
    if (!folded()) tab.setAttribute('aria-label', letters.some((l) => !l.seen) ? 'Tell us. There is a question for you' : 'Tell us');
  };

  let quiet = null;
  function told(words, act = null, ms = 4_000) {
    clearTimeout(quiet);
    line.textContent = words;
    if (act) {
      const b = made('<button type="button"></button>');
      b.textContent = act.words;
      b.dataset.do = act.do;
      line.append(b);
    }
    line.hidden = !sheet.hidden;
    level();
    quiet = setTimeout(() => (line.hidden = true), ms);
  }

  async function send() {
    const item = now;
    if (!item || item.going) return;
    item.going = true;
    const talking = mic?.item === item ? mic.stop('sent') : null;
    const nothing = !whole(item).length && !talking && !item.typed.trim() && !item.shot;
    if (nothing) {
      item.going = false;
      return say('There’s nothing in it yet.');
    }
    shut();
    told('Sending…', null, 60_000);
    await talking;
    // A picture that is still being drawn comes along; one that never gets ready doesn't hold the words up.
    await Promise.race([item.shot, after(10_000)]);
    item.parts = whole(item);
    item.state = 'ready';
    delete item.asking;
    delete item.wave;
    await save(item);
    item.free?.();
    if (item.answers) letters = letters.filter((l) => l.id !== item.answers);
    dots();
    await out(true);
  }
  let thrown = null;
  async function throwAway() {
    const item = now;
    if (!item) return shut();
    // A microphone that heard nothing leaves nothing worth an "Undo".
    const silent = mic?.item === item && mic.ears.heard() === false ? mic.part : null;
    item.talking = mic?.item === item ? mic.stop('closed') : null;
    const some = item.typed.trim() || item.parts.some((p) => p.name !== 'screen' && p !== silent && (p.size || item.talking));
    shut();
    if (thrown) void forget();
    thrown = item;
    if (!some) return forget();
    told('Thrown away.', { do: 'undo', words: 'Undo' }, 7_000);
    item.timer = setTimeout(forget, 7_500);
  }
  async function forget() {
    const item = thrown;
    thrown = null;
    if (!item) return;
    clearTimeout(item.timer);
    await item.talking;
    await item.shot;
    item.free?.();
    await store.drop(item.id);
  }
  async function undo() {
    const item = thrown;
    thrown = null;
    if (!item) return;
    clearTimeout(item.timer);
    now = item;
    delete item.going;
    busy();
    item.urls = {};
    for (const part of item.parts.filter((p) => p.type.startsWith('image/'))) {
      const [blob] = await store.bits(item.id, part.name);
      if (blob) item.urls[part.name] = URL.createObjectURL(blob);
    }
    form(null);
  }

  async function add(list) {
    const item = now;
    if (!item) return;
    // The list empties itself when the field does.
    const files = [...list];
    for (const file of files.filter((f) => f.type.startsWith('image/') || /\.(?:heic|heif)$/i.test(f.name ?? ''))) {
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
      pictures();
      await store.put('bits', `${item.id}/${name}/0`, file);
      await save(item);
    }
    level();
  }
  async function leaveOut(name) {
    now.parts = now.parts.filter((p) => p.name !== name);
    pictures();
    await store.drop(now.id, name);
    await save(now);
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
    const { id, at, typed, page, errors: went, answers, parts } = item;
    return JSON.stringify({
      id,
      me: item.me,
      at,
      now: Date.now(),
      typed,
      page,
      errors: went,
      answers,
      parts: parts.map(({ name, type, size, at: from, seconds: long }) => ({ name, type, size, at: from, seconds: long })),
    });
  };
  const LATER = `Not sent yet. It’s kept on this ${here} and goes out by itself.`;
  /** True: it has arrived. A string: it never will, and why. False: later. */
  async function deliver(item) {
    for (let n = 0; n < 3; n++) {
      const r = await post('/send', about(item), { 'content-type': 'application/json' }, 30_000);
      if (r.ok) return true;
      if (r.type === 'opaqueredirect' || r.status === 401) return null;
      if (r.status === 409) {
        const { missing = [] } = await r.json();
        for (const name of missing) {
          const part = item.parts.find((p) => p.name === name),
            blob = new Blob(await store.bits(item.id, name), { type: part?.type });
          if (!part || !blob.size) {
            item.parts = item.parts.filter((p) => p !== part);
            item.errors.push({ at: Date.now(), words: `${name} was no longer on the ${here}` });
            continue;
          }
          part.size = blob.size;
          const up = await post(`/part?id=${item.id}&name=${name}`, blob, { 'content-type': part.type }, 60_000 + blob.size / 10);
          if (up.status === 413) item.parts = item.parts.filter((p) => p !== part);
          else if (!up.ok) return up.status === 507 ? 'full' : false;
        }
        continue;
      }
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
    const one = async () => {
      const ready = (await store.all()).filter((item) => item.state === 'ready' && (!item.me || !me || item.me === me));
      let went = 0,
        why = '';
      for (const item of ready) {
        const got = await deliver(item).catch(() => false);
        if (got === true) {
          await store.drop(item.id);
          went++;
          continue;
        }
        why = got === null ? 'door' : got || 'later';
        if (got !== 'refused') break;
        item.state = 'refused';
        await save(item);
      }
      return { went, why, left: ready.length - went };
    };
    const got = locks ? await locks.request('beta-tell-out', one).catch(one) : await one();
    if (got.left && got.why !== 'refused') {
      again = setTimeout(out, Math.min(60_000, 4_000 * 2 ** tries++));
      if (watched)
        told(
          got.why === 'door'
            ? 'Your sign-in to the beta ran out. Reload the page, and it goes out.'
            : got.why === 'full'
              ? `There’s no room for it right now. It’s kept on this ${here}.`
              : onlyHere
                ? 'Not sent yet. Keep this page open, and it goes out by itself.'
                : LATER,
          null,
          8_000,
        );
    } else {
      tries = 0;
      if (got.why === 'refused') told('That one couldn’t be taken. Please say it again.', null, 8_000);
      else if (got.went) told('Sent.', null, 2_500);
      if (got.went) void news();
    }
  }
  async function news() {
    if (document.hidden) return;
    try {
      const r = await fetch(AT, { cache: 'no-store', credentials: 'same-origin', redirect: 'manual' });
      if (!r.ok) return;
      const said = await r.json();
      if (me !== said.me) {
        me = said.me;
        kept('beta-tell-me', me);
      }
      letters = said.letters.map((l) => ({ ...l, seen: l.seen || letters.some((had) => had.id === l.id && had.seen) }));
      dots();
    } catch {}
  }

  // ---------------------------------------------------------------- what is pressed
  let drag = null;
  let shotNow = null;
  const press = (shot) => {
    if (folded()) return unfold();
    if (!sheet.hidden) return now ? void 0 : shut();
    if (thrown) void forget();
    line.hidden = true;
    if (forgotten.length || letters.some((l) => !l.seen)) return offer(shot);
    open(shot);
  };
  const copied = () => {
    try {
      return copyOf();
    } catch (e) {
      wrong(`The screen could not be copied: ${e?.message}`);
      return null;
    }
  };
  const DO = {
    tab: () => {
      const shot = shotNow ?? (sheet.hidden && !now ? copied() : null);
      shotNow = null;
      press(shot);
    },
    mic: () => {
      if (mic) return mic.stop('by hand');
      now.note = '';
      return listen(now);
    },
    trade: async () => {
      const item = now;
      if (!mic) {
        item.note = '';
        await listen(item);
      }
      // Without a microphone the sheet stays, and says so.
      if (mic && now === item) fold();
    },
    send,
    close: () => (now ? throwAway() : shut()),
    drop: (el) => leaveOut(el.dataset.name),
    undo: () => ((line.hidden = true), undo()),
    new: () => {
      const { shot } = waiting;
      shut();
      open(shot);
    },
    answer: () => {
      const { shot, letter } = waiting;
      shut();
      open(shot, letter);
    },
    'this-answers': (el) => {
      const letter = letters.find((l) => l.asks && l.seen);
      now.answers = now.answers ? null : (letter?.id ?? null);
      el.classList.toggle('on', Boolean(now.answers));
      el.textContent = now.answers ? 'Goes as your answer' : 'This answers it';
      return save(now);
    },
    forget: async () => {
      const { old, shot } = waiting;
      shut();
      await store.drop(old.id);
      await lookBack();
      press(shot);
    },
    'send-old': async () => {
      const { old } = waiting;
      shut();
      old.parts = whole(old);
      old.state = 'ready';
      await save(old);
      await lookBack();
      told('Sending…', null, 60_000);
      await out(true);
    },
  };
  /** The app hears nothing of what happens in here: a letter typed here must never be a key of the desk, and its open lists stay open. */
  const mineAlone = (e) => {
    const path = e.composedPath();
    if (!path.includes(host)) {
      if (now && !sheet.hidden && e.type === 'paste' && e.clipboardData?.files.length) {
        e.preventDefault();
        e.stopImmediatePropagation();
        void add(e.clipboardData.files);
      } else if (
        now &&
        !sheet.hidden &&
        !phone &&
        (e.type === 'dragover' || e.type === 'drop') &&
        [...(e.dataTransfer?.types ?? [])].includes('Files')
      ) {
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
      case 'pointerdown':
        if (pressed !== tab || e.button) break;
        // Before anything of ours stands on the screen, and before a list of the app closes because something else has the focus.
        shotNow = sheet.hidden && !now ? copied() : null;
        drag = { id: e.pointerId, from: e.clientY, y, moved: false };
        tab.setPointerCapture(e.pointerId);
        break;
      case 'mousedown':
        if (pressed === tab) e.preventDefault();
        break;
      case 'pointermove':
        if (!drag || drag.id !== e.pointerId) break;
        if (!drag.moved && Math.abs(e.clientY - drag.from) < 7) break;
        drag.moved = true;
        tab.classList.add('held');
        y = held(drag.y + e.clientY - drag.from);
        tab.style.top = `${y}px`;
        break;
      case 'pointerup':
      case 'pointercancel': {
        if (!drag || drag.id !== e.pointerId) break;
        const { moved } = drag;
        drag = null;
        tab.classList.remove('held');
        if (!moved) break;
        shotNow = null;
        dragged = performance.now();
        kept(NEAR, String(y / innerHeight));
        stand();
        break;
      }
      case 'click':
        if (pressed === tab && performance.now() - dragged < 400) break;
        if (pressed) void DO[pressed.dataset.do](pressed);
        break;
      case 'input':
        if (el.localName !== 'textarea' || !now) break;
        now.typed = el.value;
        if (!CSS.supports('field-sizing', 'content')) {
          el.style.height = 'auto';
          el.style.height = `${el.scrollHeight + 2}px`;
        }
        // Who types without having said a word doesn't want the room recorded.
        if (mic && mic.ears.heard() === false) void mic.stop('nothing');
        clearTimeout(now.saving);
        now.saving = setTimeout((item) => item === now && save(item), 400, now);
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
        if (e.isComposing) break;
        if (e.key === 'Escape' && !sheet.hidden) {
          e.preventDefault();
          DO.close();
        } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && now) {
          e.preventDefault();
          void send();
        }
        break;
      default:
    }
  };
  // This one never leaves the button's own corner of the page, so it is heard in there.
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
  let dragged = -1_000;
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
    letterhead();
    host.setAttribute('popover', 'manual');
    settle();
    stand();
    let was = location.pathname;
    for (const type of ['wheel', 'touchmove', 'keydown', 'mousedown'])
      addEventListener(type, () => (moving = performance.now()), { capture: true, passive: true });
    addEventListener('scroll', leave, { capture: true, passive: true });
    // What a press opens may stand where the button does.
    addEventListener('click', () => [150, 500].forEach((ms) => setTimeout(stand, ms)), { capture: true, passive: true });
    setInterval(() => {
      if (document.hidden) return;
      settle();
      if (tab.classList.contains('away')) return;
      const moved = was !== location.pathname;
      was = location.pathname;
      stand(moved);
    }, 1_200);
    addEventListener('resize', () => stand(true));
    window.visualViewport?.addEventListener('resize', level);
    window.visualViewport?.addEventListener('scroll', level);
    document.addEventListener('fullscreenchange', settle);
    document.addEventListener('close', () => queueMicrotask(settle), true);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        mic?.flush();
        if (now) void save(now);
        return;
      }
      if (mic?.dead()) void mic.stop('cut');
      void out();
      void news();
    });
    addEventListener('pagehide', () => mic?.flush());
    addEventListener('online', () => ((tries = 0), void out(true)));
    // What waits in this browser shows without a line.
    await lookBack();
    await news();
    await lookBack();
    void out();
    setInterval(news, 60_000);
  };
  if (document.body) void start();
  else addEventListener('DOMContentLoaded', () => void start(), { once: true });
})();
