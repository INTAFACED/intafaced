import { createHash } from 'node:crypto';
import type { Plugin } from 'vite';

/** The desk's addresses (way-in.ts DESK_PATH, and /trade/perps, which forwards there). */
const DESK_PATHS = ['/trade/futures', '/trade/perps'];
/** The longest the first view may cover the app once the app has started, and the longest it waits for its own reads. */
const COVER_CAP_MS = 12000;
const READ_CAP_MS = 5000;

/** PROOF (never merged): the CSS the first view draws with; the entry stylesheet is not loaded yet. */
const FIRST_VIEW_CSS = `
html[data-first]{background:rgb(15 17 23)}
#df{position:fixed;inset:0;z-index:2147483000;background:rgb(15 17 23);color:rgb(231 233 238);font:13px/1.4 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;display:flex;flex-direction:column;overflow:hidden}
#df .df-bar{flex:none;display:flex;align-items:center;gap:10px;height:48px;padding:0 16px;border-bottom:1px solid rgb(35 39 51);background:rgb(20 23 34);font-weight:600;letter-spacing:.06em}
#df .df-mark{width:22px;height:22px;border-radius:6px;background:rgb(231 233 238)}
#df .df-sym{margin-left:auto;font-weight:500;letter-spacing:0;color:rgb(154 161 178)}
#df [data-testid=venue-chart]{flex:1 1 auto;display:flex;flex-direction:column;min-height:0}
#df [data-testid=pc-legend]{flex:none;display:flex;flex-wrap:wrap;gap:4px 12px;padding:10px 16px;color:rgb(154 161 178);font-variant-numeric:tabular-nums}
#df [data-testid=pc-legend] b{color:rgb(231 233 238);font-weight:600}
#df [data-testid=pc-legend] .df-chg[data-d=up]{color:rgb(38 166 154)}
#df [data-testid=pc-legend] .df-chg[data-d=down]{color:rgb(239 83 80)}
#df .df-plot{flex:1 1 auto;position:relative;min-height:0}
#df canvas{position:absolute;inset:0;width:100%;height:100%}
#df .df-doors{flex:none;display:flex;justify-content:space-around;align-items:center;height:62px;border-top:1px solid rgb(35 39 51);background:rgb(20 23 34)}
#df .df-doors i{display:block;width:20px;height:20px;border-radius:8px;background:rgb(35 39 51)}
`;

/**
 * PROOF (never merged). The desk's first view: a classic same-origin file in the head, ahead of the
 * app. On the desk's addresses it
 *   1. draws the desk's frame, the chart's legend and a candle chart from two public reads (the venue's chart markets,
 *      then the first perpetual's 5 minute candles), 240 of them, as the desk's own first view asks;
 *   2. starts the app's files downloading at once at low priority, and runs them only once the first view is drawn
 *      (its stylesheet, entry and preloads, taken out of index.html by `deskFirst` below);
 *   3. takes the first view away once the app's own chart shows a live candle (or after COVER_CAP_MS).
 * On every other address it loads the app at once. Nothing it reads is private and it keeps and writes nothing.
 */
function firstScript(parts: string[][][]): string {
  return `(function () {
  var html = document.documentElement;
  var parts = ${JSON.stringify(parts)};
  var released = false;
  var cover = null;
  var release = function () {
    if (released) return;
    released = true;
    // the entry needs #root in the page
    if (document.readyState === 'loading') return document.addEventListener('DOMContentLoaded', function () { released = false; release(); });
    for (var i = 0; i < parts.length; i++) {
      var tag = parts[i][0][0];
      var el = document.createElement(tag);
      for (var j = 1; j < parts[i].length; j++) el.setAttribute(parts[i][j][0], parts[i][j][1]);
      if (tag === 'link' && el.getAttribute('rel') === 'stylesheet') sheet = el;
      document.head.appendChild(el);
    }
    watch();
  };
  var sheet = null;
  var gone = function () {
    if (cover) cover.remove();
    cover = null;
    html.removeAttribute('data-first');
  };
  var watch = function () {
    if (!cover) return;
    var end = Date.now() + ${COVER_CAP_MS};
    var look = function () {
      var b = document.querySelector('#root [data-testid=pc-ohlc] b');
      var styled = !sheet || !!sheet.sheet;
      if ((b && /\\d/.test(b.textContent || '') && styled) || Date.now() > end) return gone();
      requestAnimationFrame(look);
    };
    look();
  };
  var path = location.pathname;
  if (${JSON.stringify(DESK_PATHS)}.indexOf(path) < 0 || typeof fetch !== 'function') return release();
  html.setAttribute('data-first', '');
  // the app's files start downloading now, at low priority, beside the first view's two reads (the link sits idle
  // during their round trips); they only run once the first view is drawn (release() appends the real tags)
  var early = function (tag, attrs) {
    var get = function (k) { for (var j = 0; j < attrs.length; j++) if (attrs[j][0] === k) return attrs[j][1]; return null; };
    var el = document.createElement('link');
    if (tag === 'script') { el.rel = 'modulepreload'; el.href = get('src'); }
    else if (get('rel') === 'stylesheet') { el.rel = 'preload'; el.as = 'style'; el.href = get('href'); }
    else { el.rel = 'modulepreload'; el.href = get('href'); }
    var co = get('crossorigin');
    if (co !== null) el.setAttribute('crossorigin', co);
    el.setAttribute('fetchpriority', 'low');
    document.head.appendChild(el);
  };
  // scripts only: the stylesheet, fetched early, arrived ahead of the two reads and held the first view back ~300 ms
  for (var e = 0; e < parts.length; e++) if (parts[e][0][0] === 'script' || !parts[e].some(function (a) { return a[0] === 'rel' && a[1] === 'stylesheet'; })) early(parts[e][0][0], parts[e].slice(1));
  var put = function (parent, tag, attrs, text) {
    var el = document.createElement(tag);
    for (var k in attrs || {}) el.setAttribute(k, attrs[k]);
    if (text !== undefined) el.textContent = text;
    parent.appendChild(el);
    return el;
  };
  var style = put(document.head, 'style', {}, ${JSON.stringify(FIRST_VIEW_CSS)});
  cover = put(document.documentElement, 'div', { id: 'df', 'aria-hidden': 'true' });
  var bar = put(cover, 'div', { class: 'df-bar' });
  put(bar, 'span', { class: 'df-mark' });
  var symbol = put(bar, 'span', { class: 'df-sym' }, '');
  var frame = put(cover, 'div', { 'data-testid': 'perps-frame', style: 'flex:1 1 auto;display:flex;flex-direction:column;min-height:0' });
  var chart = put(frame, 'div', { 'data-testid': 'venue-chart' });
  var legend = put(chart, 'div', { 'data-testid': 'pc-legend' });
  var plot = put(chart, 'div', { class: 'df-plot' });
  var canvas = put(plot, 'canvas', {});
  var doors = put(cover, 'div', { class: 'df-doors' });
  for (var d = 0; d < 4; d++) put(doors, 'i', {});
  // the cover goes in before <body> exists, so the page has something to paint at once
  var timed = function (url) {
    var stop = new AbortController();
    var wait = setTimeout(function () { stop.abort(); }, ${READ_CAP_MS});
    return fetch(url, { credentials: 'same-origin', signal: stop.signal, priority: 'high' }).then(
      function (answer) { clearTimeout(wait); return answer.ok ? answer.json() : null; },
      function () { clearTimeout(wait); return null; }
    );
  };
  var places = function (tick) {
    var s = String(tick || '1'), at = s.indexOf('.');
    return at < 0 ? 0 : s.length - at - 1;
  };
  var money = function (v, p) {
    var n = Number(v);
    return isFinite(n) ? n.toLocaleString('en', { minimumFractionDigits: p, maximumFractionDigits: p }) : '—';
  };
  var draw = function (rows) {
    var w = plot.clientWidth || innerWidth, h = plot.clientHeight || 300, r = window.devicePixelRatio || 1;
    canvas.width = Math.round(w * r);
    canvas.height = Math.round(h * r);
    var g = canvas.getContext('2d');
    g.scale(r, r);
    var lo = Infinity, hi = -Infinity, i;
    for (i = 0; i < rows.length; i++) { lo = Math.min(lo, +rows[i].lowPrice); hi = Math.max(hi, +rows[i].highPrice); }
    if (!(hi > lo)) { hi = lo + 1; }
    var pad = (hi - lo) * 0.08, top = hi + pad, span = hi - lo + 2 * pad;
    var y = function (v) { return h - ((v - (lo - pad)) / span) * h; };
    var step = w / Math.max(rows.length, 1), bw = Math.max(1, step * 0.6);
    for (i = 0; i < rows.length; i++) {
      var o = +rows[i].openPrice, c = +rows[i].closePrice, x = step * i + step / 2;
      g.strokeStyle = g.fillStyle = c >= o ? 'rgb(38 166 154)' : 'rgb(239 83 80)';
      g.beginPath(); g.moveTo(x, y(+rows[i].highPrice)); g.lineTo(x, y(+rows[i].lowPrice)); g.stroke();
      g.fillRect(x - bw / 2, Math.min(y(o), y(c)), bw, Math.max(1, Math.abs(y(o) - y(c))));
    }
  };
  var show = function (rows, tick, name) {
    var last = rows[rows.length - 1], p = places(tick);
    symbol.textContent = name;
    var o = +last.openPrice, c = +last.closePrice, diff = c - o;
    var cells = [['O', money(last.openPrice, p)], ['H', money(last.highPrice, p)], ['L', money(last.lowPrice, p)], ['C', money(last.closePrice, p)]];
    for (var i = 0; i < cells.length; i++) {
      var span = put(legend, 'span', { 'data-testid': 'pc-ohlc' }, cells[i][0] + ' ');
      put(span, 'b', {}, cells[i][1]);
    }
    put(legend, 'span', { class: 'df-chg', 'data-d': diff > 0 ? 'up' : diff < 0 ? 'down' : 'flat' }, (diff > 0 ? '+' : '') + money(diff, p) + (o > 0 ? ' (' + (diff / o * 100).toFixed(2) + '%)' : ''));
    draw(rows);
  };
  var fail = function () { release(); };
  timed('/api/v1/venue/chart-markets').then(function (list) {
    var rows = list && Array.isArray(list.value) ? list.value : [];
    var wanted = new URLSearchParams(location.search).get('symbol');
    var perps = rows.filter(function (m) { return m && m.kind === 'perpetual' && typeof m.symbol === 'string'; });
    var pick = perps.filter(function (m) { return m.symbol === wanted; })[0] || perps[0];
    if (!pick) return fail();
    return timed('/api/v1/venue/chart-candles?' + new URLSearchParams({ symbol: pick.symbol, interval: '5m', limit: '240' })).then(function (read) {
      var candles = read && Array.isArray(read.value) ? read.value : [];
      if (!candles.length) return fail();
      show(candles, pick.tickSize, pick.symbol);
      // the app starts once the first view has its candle drawn
      requestAnimationFrame(function () { setTimeout(release, 0); });
    });
  }).catch(fail);
  // a script error of the first view's own must not strand the page behind its cover
  addEventListener('error', function (e) { if (!released && e.target === window) fail(); });
})();
`;
}

const attrsOf = (tag: string): [string, string][] =>
  [...tag.matchAll(/([a-zA-Z-]+)(?:="([^"]*)")?/g)].slice(1).map((m) => [m[1]!, m[2] ?? '']);

/**
 * PROOF (never merged): takes the app's stylesheet, entry and preloads out of index.html and gives
 * them to the first-view script, which loads them at once on every address but the desk's and after the first view on the
 * desk's.
 */
export function deskFirst(): Plugin {
  return {
    name: 'intafaced:desk-first',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const html = bundle['index.html'];
      if (!html || html.type !== 'asset' || typeof html.source !== 'string') return this.error('desk-first: index.html is missing');
      const parts: string[][][] = [];
      let source = html.source;
      source = source.replace(/\s*<(script|link)\b[^>]*>(?:\s*<\/script>)?/g, (whole: string, tag: string) => {
        const attrs = attrsOf(whole.trim().replace(/<\/script>$/, ''));
        const get = (k: string) => attrs.find((a) => a[0] === k)?.[1];
        const isModule = tag === 'script' && get('type') === 'module';
        const isLink = tag === 'link' && (get('rel') === 'modulepreload' || get('rel') === 'stylesheet');
        if (!isModule && !isLink) return whole;
        parts.push([[tag], ...attrs.map((a) => [a[0], a[1]])]);
        return '';
      });
      if (!parts.some((p) => p[0]![0] === 'script')) return this.error('desk-first: index.html has no module script');
      // the entry's module goes last, after its stylesheet and preloads
      parts.sort((a, b) => Number(a[0]![0] === 'script') - Number(b[0]![0] === 'script'));
      const body = firstScript(parts);
      const fileName = `assets/desk-first-${createHash('sha256').update(body).digest('hex').slice(0, 10)}.js`;
      this.emitFile({ type: 'asset', fileName, source: body });
      if (!source.includes('</title>')) return this.error('desk-first: index.html has no <title>');
      html.source = source.replace('</title>', `</title>\n    <script src="/${fileName}"></script>`);
    },
  };
}
