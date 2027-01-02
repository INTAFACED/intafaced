import { createHash } from 'node:crypto';

export const REWIND_INGEST_PATH = '/__beta/rewind';

/**
 * Self-contained browser probe for beta REWIND (project-state#5648).
 * Strictly write-only: never exposes buffers, events, or sessionId on window/globalThis,
 * never renders any DOM element, and never wraps crypto.getRandomValues.
 */
export const REWIND_PROBE_SCRIPT = `(() => {
  'use strict';
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const INGEST = ${JSON.stringify(REWIND_INGEST_PATH)};
  const BELIEF_SYM = Symbol.for('intafaced.beta.rewind.belief');
  const MAX_BUF = 512;
  const FLUSH_MS = 2500;
  const FLUSH_THRESHOLD = 128;
  const BELIEF_MS = 2000;
  const BEACON_MAX_BYTES = 58 * 1024;
  const HOLD_THRESHOLD_MS = 180;
  const ALLOW_QUERY = new Set([
    'symbol',
    'market',
    'tab',
    'room',
    'side',
    'range',
    'view',
    'interval',
    'every',
    'depth',
    'limit',
    'coin',
  ]);
  const NAV_KEYS = new Set([
    'Enter',
    'Escape',
    'Tab',
    'Backspace',
    'ArrowUp',
    'ArrowDown',
    'ArrowLeft',
    'ArrowRight',
  ]);
  const SENSITIVE_ROUTE_RE = /^\\/(?:login|sign-in|register|sign-up|reset|verify|settings|account|support)(?:\\/|$)/i;
  const SENSITIVE_TYPE_RE = /^(?:password|email|tel|hidden)$/i;
  const SENSITIVE_AUTOCOMPLETE_RE = /(?:password|one-time-code|email|cc-)/i;
  const SENSITIVE_NAME_RE = /(?:password|passwd|pwd|code|otp|pin|email|token|secret|mnemonic|seed|phrase|dob|birth|legal|phone|identifier)/i;
  const SAFE_NUMERIC_INPUT_RE = /^[0-9.,%+-]{0,24}$/;
  const TRADE_FIELD_RE = /^(?:order[-_])?(?:size|price|quantity|amount|limit|stop|leverage|percent)$/i;
  const STATIC_LABELS = new Set(['Buy', 'Sell', 'Close', 'Close position', 'Half', 'Confirm', 'Cancel', 'Back', 'Review']);
  const WS_IN_ALLOW = new Set([
    'market',
    'markets',
    'book',
    'orderbook',
    'l2book',
    'trade',
    'trades',
    'candle',
    'candles',
    'kline',
    'mark',
    'marks',
    'price',
    'prices',
    'ticker',
    'tickers',
    'quote',
    'quotes',
    'account',
    'position',
    'positions',
    'balance',
    'balances',
    'order',
    'orders',
    'fill',
    'fills',
    'status',
    'pong',
    'subscribed',
    'unsubscribed',
  ]);
  const WS_OUT_ALLOW = new Set(['subscribe', 'unsubscribe', 'sub', 'unsub', 'ping', 'pong']);
  const WS_SENSITIVE_KEY_RE = /(?:token|auth|jwt|email|cookie|secret|password|passwd|ticket|signature|private|mnemonic|seed|phrase|key|code|otp|pin)/i;
  const EMAIL_RE = /[^\\s@<>"'\`]+@[^\\s@<>"'\`]+/g;
  const JWT_RE = /eyJ[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{4,}\\.[A-Za-z0-9_-]{4,}/g;
  const HEX64_RE = /(?:0x)?[0-9a-fA-F]{64,}/g;
  const PREFIXED_KEY_RE = /(?:ifc|sk|pk|stkt|ghp|gho|whsec)_[A-Za-z0-9_-]{6,}/g;
  const LONG_CODE_RE = /\\b\\d{6,}\\b/g;
  const MODIFIER_ONLY_KEYS = new Set(['Shift', 'Control', 'Meta', 'Alt', 'CapsLock']);

  const origFetch = typeof window.fetch === 'function' ? window.fetch.bind(window) : null;
  const origSendBeacon =
    typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function'
      ? navigator.sendBeacon.bind(navigator)
      : null;

  const sessionId = (() => {
    const bytes = new Uint8Array(12);
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
    }
    let hex = '';
    for (let i = 0; i < bytes.length; i += 1) hex += bytes[i].toString(16).padStart(2, '0');
    return hex;
  })();

  let active = true;
  let verified = false;
  let seq = 0;
  let reqNum = 0;
  let wsNum = 0;
  let headerSent = false;
  let beliefReader = null;
  let lastBeliefJson = null;
  let flushTimer = null;
  let immediateFlushTimer = null;
  let beliefTimer = null;
  let delayedBeliefTimer = null;
  let resizeTimer = null;
  const buf = [];
  const pointers = new Map();

  const nowPerf = () =>
    typeof performance !== 'undefined' && typeof performance.now === 'function' ? Math.round(performance.now()) : 0;

  const cleanPath = (raw) => {
    const s = String(raw || '/').split(/[?#]/, 1)[0] || '/';
    return s.startsWith('/') ? s.slice(0, 160) : '/';
  };

  /** Where they stand, with what an address may say of it: "/trade/futures?symbol=BTC-PERP" opens another page than "/trade/futures". */
  const standsAt = () => {
    if (typeof location === 'undefined') return '/';
    const path = cleanPath(location.pathname);
    if (SENSITIVE_ROUTE_RE.test(path)) return path;
    try {
      const kept = [...new URLSearchParams(location.search || '')].filter(([k, v]) => ALLOW_QUERY.has(k) && /^[\\w:/.-]{1,24}$/.test(v));
      return kept.length ? path + '?' + kept.map(([k, v]) => k + '=' + v).join('&') : path;
    } catch {
      return path;
    }
  };

  const scrubInline = (text, maxLen = 180) =>
    String(text == null ? '' : text)
      .replace(JWT_RE, '[REDACTED]')
      .replace(PREFIXED_KEY_RE, '[REDACTED]')
      .replace(EMAIL_RE, '[REDACTED]')
      .replace(HEX64_RE, '[REDACTED]')
      .replace(LONG_CODE_RE, '[REDACTED]')
      .replace(/\\s+/g, ' ')
      .trim()
      .slice(0, maxLen);

  const scrubWsString = (text, maxLen = 240) =>
    String(text == null ? '' : text)
      .replace(JWT_RE, '[REDACTED]')
      .replace(PREFIXED_KEY_RE, '[REDACTED]')
      .replace(EMAIL_RE, '[REDACTED]')
      .replace(HEX64_RE, '[REDACTED]')
      .slice(0, maxLen);

  const hasTestMarker = () => {
    try {
      return Boolean(document.querySelector('[data-money-mode="test"]'));
    } catch {
      return false;
    }
  };

  const clearTimers = () => {
    if (flushTimer !== null) {
      clearInterval(flushTimer);
      flushTimer = null;
    }
    if (immediateFlushTimer !== null) {
      clearTimeout(immediateFlushTimer);
      immediateFlushTimer = null;
    }
    if (beliefTimer !== null) {
      clearInterval(beliefTimer);
      beliefTimer = null;
    }
    if (delayedBeliefTimer !== null) {
      clearTimeout(delayedBeliefTimer);
      delayedBeliefTimer = null;
    }
    if (resizeTimer !== null) {
      clearTimeout(resizeTimer);
      resizeTimer = null;
    }
  };

  const stop = () => {
    active = false;
    verified = false;
    beliefReader = null;
    buf.length = 0;
    pointers.clear();
    clearTimers();
    try {
      delete globalThis[BELIEF_SYM];
    } catch {}
  };

  const verifyMode = () => {
    if (!active) return false;
    if (verified) return true;
    if (hasTestMarker()) {
      verified = true;
      return true;
    }
    if (document.readyState && document.readyState !== 'loading') {
      stop();
      return false;
    }
    return false;
  };

  if (document.readyState && document.readyState !== 'loading') {
    if (!verifyMode()) return;
  } else if (typeof document.addEventListener === 'function') {
    document.addEventListener(
      'DOMContentLoaded',
      () => {
        if (!hasTestMarker()) stop();
        else verified = true;
      },
      { once: true, passive: true },
    );
  }

  const registerBelief = function registerBeliefReader(reader) {
    if (active && typeof reader === 'function' && beliefReader === null) {
      beliefReader = reader;
    }
    try {
      delete globalThis[BELIEF_SYM];
    } catch {}
  };
  try {
    Object.defineProperty(globalThis, BELIEF_SYM, {
      configurable: true,
      writable: true,
      enumerable: false,
      value: registerBelief,
    });
  } catch {
    try {
      globalThis[BELIEF_SYM] = registerBelief;
    } catch {}
  }

  const viewportOf = () => ({
    width: typeof window.innerWidth === 'number' ? window.innerWidth : 0,
    height: typeof window.innerHeight === 'number' ? window.innerHeight : 0,
    dpr: typeof window.devicePixelRatio === 'number' && window.devicePixelRatio > 0 ? window.devicePixelRatio : 1,
  });

  const initialHeader = {
    route: standsAt(),
    viewport: viewportOf(),
  };

  const scheduleImmediateFlush = () => {
    if (!active || immediateFlushTimer !== null) return;
    if (typeof setTimeout === 'function') {
      immediateFlushTimer = setTimeout(() => {
        immediateFlushTimer = null;
        flushFetch();
      }, 0);
    }
  };

  const push = (ev) => {
    if (!active) return;
    const item = Object.assign({ seq: ++seq, tMs: nowPerf(), ts: Date.now() }, ev);
    if (buf.length >= MAX_BUF) buf.shift();
    buf.push(item);
    if (buf.length > FLUSH_THRESHOLD) scheduleImmediateFlush();
  };

  push({ kind: 'session.coord', ...initialHeader });

  const allowQuery = (urlObj) => {
    const out = {};
    if (!urlObj || !urlObj.searchParams) return out;
    for (const [k, v] of urlObj.searchParams.entries()) {
      if (!ALLOW_QUERY.has(k)) continue;
      out[k] = scrubInline(v, 64);
    }
    return out;
  };

  const addRidHeader = (input, init, rid) => {
    const src =
      init && init.headers !== undefined
        ? init.headers
        : input && typeof input === 'object' && input.headers !== undefined
          ? input.headers
          : undefined;
    let headers;
    if (typeof Headers === 'function') {
      headers = new Headers(src);
      headers.set('x-beta-rid', rid);
    } else {
      headers = Object.assign({}, src || {});
      headers['x-beta-rid'] = rid;
    }
    return Object.assign({}, init || {}, { headers });
  };

  const failureName = (err) => {
    try {
      const name = err && err.name;
      if (['AbortError', 'TimeoutError', 'NetworkError', 'TypeError', 'RangeError', 'SyntaxError'].includes(name)) return name;
    } catch {}
    return 'Error';
  };

  const wrapResponse = (res, meta) => {
    if (!res || typeof res !== 'object') return res;
    let bodyDone = false;
    const markBody = (error) => {
      if (bodyDone || !active) return;
      bodyDone = true;
      push({ kind: 'http.body', rid: meta.rid, status: meta.status, ok: !error && meta.ok, ...(error ? { error, errorMessage: '' } : {}) });
    };
    for (const method of ['text', 'json', 'arrayBuffer', 'blob']) {
      const orig = typeof res[method] === 'function' ? res[method] : null;
      if (!orig) continue;
      try {
        Object.defineProperty(res, method, {
          configurable: true,
          writable: true,
          value: function wrappedRead() {
            const p = orig.apply(this, arguments);
            if (p && typeof p.then === 'function') p.then(() => markBody(), (err) => markBody(failureName(err)));
            return p;
          },
        });
      } catch {}
    }
    if (typeof res.clone === 'function') {
      const origClone = res.clone;
      try {
        Object.defineProperty(res, 'clone', {
          configurable: true,
          writable: true,
          value: function wrappedClone() {
            return wrapResponse(origClone.apply(this, arguments), meta);
          },
        });
      } catch {}
    }
    return res;
  };

  if (origFetch) {
    window.fetch = function rewindFetch(input, init) {
      if (!active) return origFetch(input, init);
      let urlObj = null;
      try {
        const rawUrl =
          typeof Request === 'function' && input instanceof Request
            ? input.url
            : input && typeof input === 'object' && typeof input.url === 'string'
              ? input.url
              : String(input);
        urlObj = new URL(rawUrl, location.href);
      } catch {
        return origFetch(input, init);
      }
      const p = urlObj.pathname;
      const sameOrigin = typeof location !== 'undefined' && urlObj.origin === location.origin;
      const trackable =
        sameOrigin &&
        p.startsWith('/api/') &&
        !p.startsWith('/__beta/') &&
        !p.startsWith('/__tour/') &&
        !p.startsWith('/__test-wallet-provider/');
      if (!trackable) return origFetch(input, init);

      const rid = sessionId + '.' + ++reqNum;
      const method = String(
        (init && init.method) || (input && typeof input === 'object' && input.method) || 'GET',
      )
        .toUpperCase()
        .slice(0, 12);
      push({ kind: 'http.start', rid, method, path: p, query: allowQuery(urlObj) });

      let nextInit;
      try {
        nextInit = addRidHeader(input, init, rid);
      } catch {
        return origFetch(input, init);
      }
      const promise = origFetch(input, nextInit);
      if (promise && typeof promise.then === 'function') {
        promise.then(
          (res) => {
            if (!active || !res) return;
            const status = typeof res.status === 'number' ? res.status : 0;
            const ok = Boolean(res.ok);
            let contentType = '';
            let headers;
            try {
              contentType = String(res.headers && res.headers.get ? res.headers.get('content-type') || '' : '')
                .split(';')[0]
                .trim()
                .slice(0, 80);
              const delay = res.headers.get('retry-after');
              if (typeof delay === 'string' && /^[0-9]{1,5}$/.test(delay)) headers = { 'retry-after': delay };
            } catch {}
            push({ kind: 'http.headers', rid, status, ok, contentType, headers });
            wrapResponse(res, { rid, status, ok });
          },
          (err) => {
            if (!active) return;
            push({ kind: 'http.error', rid, error: failureName(err) });
          },
        );
      }
      return promise;
    };
  }

  const sanitizeWsValue = (val, depth = 0) => {
    if (val === null || val === undefined || typeof val === 'number' || typeof val === 'boolean') return val;
    if (typeof val === 'string') return scrubWsString(val, 240);
    if (depth >= 5) return '[TRUNCATED]';
    if (Array.isArray(val)) return val.slice(0, 64).map((x) => sanitizeWsValue(x, depth + 1));
    if (typeof val === 'object') {
      const out = {};
      let count = 0;
      for (const k of Object.keys(val)) {
        if (count >= 40) break;
        if (WS_SENSITIVE_KEY_RE.test(k)) continue;
        out[k] = sanitizeWsValue(val[k], depth + 1);
        count += 1;
      }
      return out;
    }
    return undefined;
  };

  const wsFrameKind = (obj) => {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return '';
    const raw = obj.type || obj.channel || obj.topic || obj.event || obj.op || obj.action || obj.method || '';
    return String(raw).toLowerCase().trim();
  };

  const filterWsIn = (rawData) => {
    if (typeof rawData !== 'string' || rawData.length === 0 || rawData.length > 65536) return null;
    let parsed;
    try {
      parsed = JSON.parse(rawData);
    } catch {
      return null;
    }
    const kind = wsFrameKind(parsed);
    if (!kind) return null;
    const head = kind.split(/[.:/]/)[0];
    if (!WS_IN_ALLOW.has(kind) && !WS_IN_ALLOW.has(head)) return null;
    const clean = sanitizeWsValue(parsed, 0);
    try {
      if (JSON.stringify(clean).length > 16384) return { type: kind, truncated: true };
    } catch {
      return null;
    }
    return clean;
  };

  const filterWsOut = (rawData) => {
    if (typeof rawData !== 'string' || rawData.length === 0 || rawData.length > 8192) return null;
    let parsed;
    try {
      parsed = JSON.parse(rawData);
    } catch {
      return null;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const op = String(parsed.type || parsed.op || parsed.action || parsed.method || '')
      .toLowerCase()
      .trim();
    if (!WS_OUT_ALLOW.has(op)) return null;
    return sanitizeWsValue(parsed, 0);
  };

  const OrigWS = typeof window.WebSocket === 'function' ? window.WebSocket : null;
  if (OrigWS) {
    const RewindWebSocket = function RewindWebSocket(url, protocols) {
      const ws = protocols !== undefined ? new OrigWS(url, protocols) : new OrigWS(url);
      if (!active) return ws;
      let urlObj = null;
      try {
        urlObj = new URL(String(url), location.href);
      } catch {
        return ws;
      }
      const sameHost = typeof location !== 'undefined' && urlObj.host === location.host;
      const p = urlObj.pathname;
      const trackable = sameHost && (p === '/ws' || p.startsWith('/ws/') || p.startsWith('/api/'));
      if (!trackable) return ws;

      const connId = 'ws-' + ++wsNum;
      const wsPath = cleanPath(p);
      if (typeof ws.addEventListener === 'function') {
        ws.addEventListener('open', () => push({ kind: 'ws.open', connId, path: wsPath }));
        ws.addEventListener('message', (ev) => {
          const frame = filterWsIn(ev && ev.data);
          if (frame) push({ kind: 'ws.in', connId, frame });
        });
        ws.addEventListener('close', (ev) => {
          push({ kind: 'ws.close', connId, code: ev && typeof ev.code === 'number' ? ev.code : 0, clean: Boolean(ev && ev.wasClean) });
        });
        ws.addEventListener('error', () => push({ kind: 'ws.error', connId }));
      }
      if (typeof ws.send === 'function') {
        const origSend = ws.send;
        try {
          Object.defineProperty(ws, 'send', {
            configurable: true,
            writable: true,
            value: function wrappedSend(data) {
              if (active) {
                const frame = filterWsOut(data);
                if (frame) push({ kind: 'ws.out', connId, frame });
              }
              return origSend.apply(this, arguments);
            },
          });
        } catch {}
      }
      return ws;
    };
    RewindWebSocket.prototype = OrigWS.prototype;
    for (const c of ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED']) {
      if (c in OrigWS) RewindWebSocket[c] = OrigWS[c];
    }
    window.WebSocket = RewindWebSocket;
  }

  const attrOf = (el, name) => {
    try {
      return el && typeof el.getAttribute === 'function' ? el.getAttribute(name) : null;
    } catch {
      return null;
    }
  };

  const closestSafe = (el, sel) => {
    try {
      return el && typeof el.closest === 'function' ? el.closest(sel) : null;
    } catch {
      return null;
    }
  };

  const isSensitiveElement = (el) => {
    const route = cleanPath(typeof location !== 'undefined' ? location.pathname : '/');
    if (SENSITIVE_ROUTE_RE.test(route)) return true;
    if (!el || typeof el !== 'object') return false;
    if (closestSafe(el, '[data-sensitive], form[data-auth]')) return true;
    const type = String(el.type || attrOf(el, 'type') || '');
    if (SENSITIVE_TYPE_RE.test(type)) return true;
    const ac = String(attrOf(el, 'autocomplete') || '');
    if (SENSITIVE_AUTOCOMPLETE_RE.test(ac)) return true;
    const im = String(attrOf(el, 'inputmode') || '').toLowerCase();
    if (im === 'numeric') return true;
    const name = String(el.name || attrOf(el, 'name') || '');
    if (SENSITIVE_NAME_RE.test(name)) return true;
    return false;
  };

  const cssPathOf = (el) => {
    const parts = [];
    let cur = el;
    for (let depth = 0; cur && depth < 4; depth += 1) {
      const tag = typeof cur.tagName === 'string' ? cur.tagName.toLowerCase() : '';
      if (!tag || tag === 'html' || tag === 'body') break;
      let seg = tag;
      const cls = typeof cur.className === 'string' ? cur.className : '';
      if (cls) {
        const safe = cls
          .trim()
          .split(/\\s+/)
          .filter((c) => /^[A-Za-z_-][A-Za-z0-9_-]{0,24}$/.test(c) && !/\\d{5,}/.test(c))
          .slice(0, 2);
        if (safe.length) seg += '.' + safe.join('.');
      }
      if (cur.parentElement) {
        // Backwards from the button itself: the live list of a long table took milliseconds of every press.
        let idx = 1;
        for (let sib = cur.previousElementSibling; sib; sib = sib.previousElementSibling) {
          if (sib.tagName === cur.tagName) idx += 1;
        }
        seg += ':nth-of-type(' + idx + ')';
      }
      parts.unshift(seg);
      cur = cur.parentElement;
    }
    return parts.join(' > ').slice(0, 140);
  };

  const safeId = (s) => typeof s === 'string' && /^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/.test(s) && scrubInline(s) === s;
  const describeTarget = (el, pt) => {
    if (!el || typeof el !== 'object') return null;
    const sensitive = isSensitiveElement(el);
    const tag = typeof el.tagName === 'string' ? el.tagName.toLowerCase() : '';
    const out = {};
    if (tag) out.tag = tag;
    if (sensitive) return out;
    if (pt && typeof pt.clientX === 'number' && typeof pt.clientY === 'number') {
      out.x = Math.round(pt.clientX);
      out.y = Math.round(pt.clientY);
    }
    const testId = attrOf(el, 'data-testid');
    if (safeId(testId)) {
      out.testId = testId;
      // A named button can be located directly without walking its DOM on the press.
      if (tag === 'button') {
        const label = el.textContent;
        if (STATIC_LABELS.has(label)) out.label = label;
        return out;
      }
    }
    const role = attrOf(el, 'role');
    if (safeId(role)) out.role = role;
    const name = el.name || attrOf(el, 'name');
    if (TRADE_FIELD_RE.test(name)) out.name = name;
    const aria = attrOf(el, 'aria-label');
    if (STATIC_LABELS.has(aria)) out.ariaLabel = aria;
    const cssPath = cssPathOf(el);
    if (cssPath) out.cssPath = cssPath;

    const btn = closestSafe(el, 'button, a, [role="button"], [role="tab"]');
    if (btn && !isSensitiveElement(btn) && tag !== 'input' && tag !== 'textarea' && tag !== 'select') {
      const rawText = String(btn.textContent || '').replace(/\\s+/g, ' ').trim();
      if (STATIC_LABELS.has(rawText)) out.label = rawText;
    }
    return out;
  };

  const sampleBelief = () => {
    if (!active || typeof beliefReader !== 'function') return;
    let snapshot;
    try {
      snapshot = beliefReader();
    } catch {
      return;
    }
    if (!snapshot || typeof snapshot !== 'object') return;
    let serialized;
    try {
      serialized = JSON.stringify(snapshot);
    } catch {
      return;
    }
    if (serialized === lastBeliefJson) return;
    lastBeliefJson = serialized;
    push({ kind: 'belief', snapshot });
  };

  const scheduleDelayedBelief = () => {
    if (!active || typeof beliefReader !== 'function') return;
    if (delayedBeliefTimer !== null) clearTimeout(delayedBeliefTimer);
    delayedBeliefTimer = setTimeout(() => {
      delayedBeliefTimer = null;
      sampleBelief();
    }, 50);
  };

  const passiveCapture = { capture: true, passive: true };
  // The button people tell us something with (beta-tell-page.js) is no part of the app, and a replay has no such button to press.
  const told = (e) => Boolean(e && e.target && e.target.id === 'beta-tell');
  if (typeof window.addEventListener === 'function') {
    window.addEventListener(
      'pointerdown',
      (e) => {
        if (!active || told(e)) return;
        const pid = typeof e.pointerId === 'number' ? e.pointerId : 0;
        if (pointers.size >= 8) {
          const oldest = pointers.keys().next().value;
          if (oldest !== undefined) pointers.delete(oldest);
        }
        pointers.set(pid, {
          downMs: nowPerf(),
          x: typeof e.clientX === 'number' ? e.clientX : 0,
          y: typeof e.clientY === 'number' ? e.clientY : 0,
          peakDx: 0,
          peakDy: 0,
          peakSquared: 0,
          target: describeTarget(e.target, e),
        });
      },
      passiveCapture,
    );

    // A hold can leave the button and return before release. Keep just the farthest point.
    const trackMove = (rec, dx, dy) => {
      const squared = dx * dx + dy * dy;
      if (squared > rec.peakSquared) {
        rec.peakSquared = squared;
        rec.peakDx = dx;
        rec.peakDy = dy;
        rec.peakAtMs = nowPerf();
      }
    };
    window.addEventListener('pointermove', (e) => {
      if (!active || !pointers.size) return;
      const rec = pointers.get(e.pointerId);
      if (rec) trackMove(rec, e.clientX - rec.x, e.clientY - rec.y);
    }, passiveCapture);

    const endPointer = (e, cancelled) => {
      if (!active) return;
      const pid = typeof e.pointerId === 'number' ? e.pointerId : 0;
      if (told(e) && !pointers.has(pid)) return;
      const rec = pointers.get(pid);
      pointers.delete(pid);
      const upMs = nowPerf();
      const target = rec ? rec.target : describeTarget(e.target, e);
      if (!rec) {
        if (!cancelled) {
          push({ kind: 'ui.press', target, durationMs: 0, movedPx: 0 });
          scheduleDelayedBelief();
        }
        return;
      }
      const durationMs = Math.max(0, upMs - rec.downMs);
      const dx = (typeof e.clientX === 'number' ? e.clientX : rec.x) - rec.x;
      const dy = (typeof e.clientY === 'number' ? e.clientY : rec.y) - rec.y;
      trackMove(rec, dx, dy);
      const movedPx = Math.round(Math.sqrt(rec.peakSquared));
      if (!cancelled && durationMs < HOLD_THRESHOLD_MS) {
        push({ kind: 'ui.press', target, durationMs, movedPx });
      } else {
        push({
          kind: 'ui.hold', target, downMs: rec.downMs, upMs, durationMs, cancelled, movedPx,
          peakDx: rec.peakDx, peakDy: rec.peakDy, peakAtMs: Math.min(rec.peakAtMs ?? upMs, upMs),
          endDx: dx, endDy: dy,
        });
      }
      scheduleDelayedBelief();
    };

    window.addEventListener('pointerup', (e) => endPointer(e, false), passiveCapture);
    window.addEventListener('pointercancel', (e) => endPointer(e, true), passiveCapture);

    window.addEventListener(
      'keydown',
      (e) => {
        if (!active || told(e)) return;
        const el = e.target || document.activeElement;
        const key = String(e.key || '');
        if (!key || MODIFIER_ONLY_KEYS.has(key)) return;
        const isNav = NAV_KEYS.has(key);
        const hasMod = Boolean(e.ctrlKey || e.metaKey || e.altKey);
        const sensitive = isSensitiveElement(el);
        if (sensitive) {
          if (isNav) {
            push({ kind: 'ui.key', key, ctrl: !!e.ctrlKey, meta: !!e.metaKey, alt: !!e.altKey, shift: !!e.shiftKey });
          } else {
            push({ kind: 'ui.key', key: '[REDACTED]', redacted: true });
          }
          return;
        }
        if (isNav || hasMod) {
          push({
            kind: 'ui.key',
            key: key.slice(0, 16),
            ctrl: !!e.ctrlKey,
            meta: !!e.metaKey,
            alt: !!e.altKey,
            shift: !!e.shiftKey,
          });
        }
      },
      passiveCapture,
    );

    const onInputOrChange = (e) => {
      if (!active || told(e)) return;
      const el = e.target;
      if (!el || typeof el !== 'object') return;
      const target = describeTarget(el, null);
      const decimal = attrOf(el, 'inputmode') === 'decimal';
      const trade = decimal || TRADE_FIELD_RE.test(target.name) || TRADE_FIELD_RE.test(target.testId);
      const val = typeof el.value === 'string' ? el.value : '';
      if (trade && !isSensitiveElement(el) && SAFE_NUMERIC_INPUT_RE.test(val) && !/^[0-9]{6,8}$/.test(val)) {
        if (decimal) target.inputMode = 'decimal';
        push({ kind: 'ui.input', target, allowlistedTradeField: true, value: val });
      } else {
        push({ kind: 'ui.input', target, redacted: true, length: val.length });
      }
    };
    window.addEventListener('input', onInputOrChange, passiveCapture);
    window.addEventListener('change', onInputOrChange, passiveCapture);

    let lastRoute = standsAt();
    const emitNav = (force) => {
      if (!active) return;
      const route = standsAt();
      if (!force && route === lastRoute) return;
      lastRoute = route;
      push({ kind: 'ui.nav', route });
      sampleBelief();
    };

    if (typeof history !== 'undefined' && history) {
      for (const fnName of ['pushState', 'replaceState']) {
        const orig = typeof history[fnName] === 'function' ? history[fnName] : null;
        if (!orig) continue;
        history[fnName] = function wrappedHistory() {
          const ret = orig.apply(this, arguments);
          emitNav(fnName === 'pushState');
          return ret;
        };
      }
    }
    window.addEventListener('popstate', () => emitNav(true), { passive: true });

    window.addEventListener(
      'resize',
      () => {
        if (!active) return;
        if (resizeTimer !== null) clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => {
          resizeTimer = null;
          const vp = viewportOf();
          push({ kind: 'ui.resize', width: vp.width, height: vp.height, dpr: vp.dpr });
        }, 250);
      },
      { passive: true },
    );

    window.addEventListener(
      'error',
      (e) => {
        if (!active) return;
        let filename = '';
        // A file that did not load names no error. Ours is a fault, somebody else's (Cloudflare's own script) is not.
        const el = e.target && e.target.tagName ? e.target : null;
        try {
          const from = el ? el.src || el.href : e.filename;
          if (from) {
            const u = new URL(String(from), location.href);
            if (u.origin === location.origin) filename = cleanPath(u.pathname);
          }
        } catch {}
        if (el && !filename) return;
        push({
          kind: 'fault',
          fault: true,
          source: 'error',
          message: scrubInline(e.message || (el ? 'A file did not load' : 'Error'), 180),
          filename,
          lineno: typeof e.lineno === 'number' ? e.lineno : 0,
          colno: typeof e.colno === 'number' ? e.colno : 0,
        });
        sampleBelief();
      },
      passiveCapture,
    );

    window.addEventListener(
      'unhandledrejection',
      (e) => {
        if (!active) return;
        const r = e && e.reason;
        const msg = r && r.message !== undefined ? (r.name || 'Error') + ': ' + r.message : String(r);
        push({
          kind: 'fault',
          fault: true,
          source: 'rejection',
          message: scrubInline(msg, 180),
          filename: '',
          lineno: 0,
          colno: 0,
        });
        sampleBelief();
      },
      passiveCapture,
    );
  }

  const utf8ByteLength = (str) => {
    if (typeof TextEncoder === 'function') return new TextEncoder().encode(str).byteLength;
    return str.length * 2;
  };

  const buildPayload = (events, maxBytes) => {
    const list = events.slice();
    const hdr = headerSent ? undefined : initialHeader;
    let json = JSON.stringify(hdr ? { sessionId, header: hdr, events: list } : { sessionId, events: list });
    if (maxBytes !== undefined) {
      while (list.length > 1 && utf8ByteLength(json) > maxBytes) {
        list.shift();
        json = JSON.stringify(hdr ? { sessionId, header: hdr, events: list } : { sessionId, events: list });
      }
      if (utf8ByteLength(json) > maxBytes) return null;
    }
    headerSent = true;
    return json;
  };

  const flushFetch = () => {
    if (!active || buf.length === 0 || !origFetch) return;
    if (!verifyMode()) return;
    const events = buf.splice(0, buf.length);
    const json = buildPayload(events);
    if (!json) return;
    try {
      const p = origFetch(INGEST, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: json,
      });
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch {}
  };

  const flushBeacon = () => {
    if (!active || buf.length === 0 || !origSendBeacon) return;
    if (!verifyMode()) return;
    const events = buf.splice(0, buf.length);
    const json = buildPayload(events, BEACON_MAX_BYTES);
    if (!json) return;
    try {
      const body = typeof Blob === 'function' ? new Blob([json], { type: 'application/json' }) : json;
      origSendBeacon(INGEST, body);
    } catch {}
  };

  if (typeof document.addEventListener === 'function') {
    document.addEventListener(
      'visibilitychange',
      () => {
        if (!active) return;
        const hidden = Boolean(document.hidden);
        push({ kind: 'ui.visibility', state: hidden ? 'hidden' : 'visible' });
        if (hidden) flushBeacon();
      },
      { passive: true },
    );
  }
  if (typeof window.addEventListener === 'function') {
    window.addEventListener('pagehide', () => flushBeacon(), { passive: true });
    // Somebody tells us that something was off: what they did right before goes along at once.
    window.addEventListener('intafaced:felt', () => flushFetch(), { passive: true });
    window.addEventListener('intafaced:told', (e) => {
      if (!active) return;
      if (/^[0-9a-f]{16}$/.test(e.detail)) push({ kind: 'told', id: e.detail });
      flushFetch();
    }, { passive: true });
  }

  if (typeof setInterval === 'function') {
    flushTimer = setInterval(flushFetch, FLUSH_MS);
    beliefTimer = setInterval(sampleBelief, BELIEF_MS);
  }
})();
`;

export const REWIND_PROBE_HASH = createHash('sha256').update(REWIND_PROBE_SCRIPT).digest('hex').slice(0, 12);
export const REWIND_PROBE_PATH = `/__beta/rewind-${REWIND_PROBE_HASH}.js`;

/**
 * Injects the deferred classic REWIND probe tag immediately after <head> (or <head ...>)
 * ONLY when explicitly enabled and the page carries the TEST money-mode marker.
 * `defer` keeps it off the HTML parser critical path while still executing in document order
 * before the app's module entry (`<script type="module">`).
 */
export function withRewindProbe(html, enabled) {
  if (enabled !== true || typeof html !== 'string' || !html.includes('data-money-mode="test"')) return html;
  if (html.includes(REWIND_PROBE_PATH)) return html;
  if (!/<head(?:\s[^>]*)?>/i.test(html)) return html;
  return html.replace(/<head(?:\s[^>]*)?>/i, (head) => `${head}<script src="${REWIND_PROBE_PATH}" defer></script>`);
}
