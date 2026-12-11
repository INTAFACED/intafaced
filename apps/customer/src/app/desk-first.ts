import { DESK_PATHS } from './desk-paths';

/**
 * The desk's first view on a phone: a lighter first screen, the desk's key prices first and its chart a moment later, so
 * the desk opens on a slow phone well before its code has arrived. The frame (`#desk-first`, FRAME and FRAME_CSS below)
 * is the desk's phone layout drawn with the kit's tokens from the entry stylesheet, its words as placeholders. On the
 * desk's addresses at phone width this script puts it on the page before the body is parsed, reads the opening market's
 * newest candle from the venue's two public chart reads, and writes the market and its prices into it, so the desk's key
 * prices are on screen while the app's code is still on its way. The app is never held back: it downloads, runs and
 * draws in #root under the frame, at its full size.
 *
 * The frame leaves once the app's own desk shows its live price (the chart's legend holds a number), or its phone part
 * is not the chart, or OVER_APP_MS after the app's desk frame is drawn, or once #root shows an error; on the address
 * changing, on any error event, and after FIRST_CAP_MS at the latest. It never takes a press (pointer-events: none), is
 * hidden from assistive technology, and draws its figures through CSS (`content: attr(data-v)`), so no page selector by
 * text, role or test id ever finds a second copy outside #root.
 *
 * It reads only what the venue publishes to everyone, sends no token and keeps nothing. Anywhere else it puts nothing on
 * the page.
 */
const FIRST_CAP_MS = 10000;
/** The longest each of its two reads may take: past it the frame stays a frame and the app's own reads draw the prices. */
const READ_CAP_MS = 5000;
/** How long the frame may stay over the app's own desk frame before it goes anyway. */
const OVER_APP_MS = 1500;
/** How often it looks whether the app's desk has taken over. */
const CHECK_MS = 100;
/** The phone width the app draws its phone desk at (index.html's frames, the kit's 48rem phone break). */
const PHONE_QUERY = '(max-width: 47.99rem)';

/**
 * The frame's look: each block where the desk's phone layout puts it (PerpsFrame.tsx: the app bar, the parts' tabs, the
 * market line, the chart panel's head, keys and legend, the plot and its foot, the doors bar), measured on the desk at
 * 390 wide. It sits over #root, which draws the real desk under it at its full size; its figures are drawn by CSS from
 * data-v. It lives here and not in index.html because the page itself is served uncompressed and this file is not.
 */
const FRAME_CSS = `
#desk-first {
  display: none;
}
html[data-boot='desk'] #desk-first {
  display: flex;
}
#desk-first {
  position: fixed;
  inset: 0;
  z-index: 2147483000;
  flex-direction: column;
  overflow: hidden;
  pointer-events: none;
  background: var(--lit-page);
  color: var(--lit-text-1);
  font: 400 13px/1.45 var(--lit-font-ui);
  font-variant-numeric: tabular-nums;
}
/* under the TEST banner's fixed strip, as the app's body is (deployment/test-banner.mjs) */
html:has(#local-test-stack-banner) #desk-first {
  top: 28px;
}
#desk-first * {
  box-sizing: border-box;
}
#desk-first i {
  display: block;
  flex: none;
  block-size: 10px;
  border-radius: 4px;
  background: var(--lit-solid-bg-raised);
}
#desk-first .df-v::before {
  content: attr(data-v);
}
#desk-first .df-top {
  display: flex;
  flex: none;
  align-items: center;
  gap: 8px;
  block-size: 44px;
  padding-inline: 12px 20px;
}
#desk-first .df-mark {
  inline-size: 22px;
  block-size: 22px;
  border-radius: 0;
  background: var(--lit-text-1);
  -webkit-mask: url(/brand/mark-small.svg) center / contain no-repeat;
  mask: url(/brand/mark-small.svg) center / contain no-repeat;
}
#desk-first .df-chip {
  inline-size: 126px;
  block-size: 36px;
  margin-inline-start: 4px;
  border-radius: 8px;
  background: var(--lit-solid-bg);
}
#desk-first .df-top .df-chev {
  inline-size: 8px;
  block-size: 6px;
}
#desk-first .df-top .df-dot {
  inline-size: 14px;
  block-size: 14px;
}
#desk-first .df-top .df-end {
  margin-inline: auto 30px;
}
#desk-first .df-tabs {
  display: flex;
  flex: none;
  align-items: center;
  gap: 20px;
  position: relative;
  block-size: 45px;
  padding-inline: 10px;
  border-block-end: 1px solid var(--lit-line);
}
#desk-first .df-tabs::after {
  content: '';
  position: absolute;
  inset: auto auto -1px 0;
  inline-size: 54px;
  block-size: 2px;
  background: var(--lit-accent-fill);
}
#desk-first .df-ticker {
  flex: none;
  display: grid;
  align-content: center;
  gap: 6px;
  block-size: 53px;
  padding-inline: 14px;
}
#desk-first .df-line {
  display: flex;
  align-items: center;
  gap: 8px;
}
#desk-first .df-ticker b {
  font-weight: 700;
}
#desk-first .df-panel {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-block-size: 0;
  margin: 0 4px 70px;
  background: var(--lit-solid-bg);
}
#desk-first .df-head {
  flex: none;
  display: grid;
  align-content: center;
  gap: 0;
  grid-template-rows: 44px 41px;
  align-items: center;
  block-size: 85px;
  padding-inline: 16px 18px;
  border-block-end: 1px solid var(--lit-line);
}
#desk-first .df-head b {
  font-size: 15px;
  font-weight: 600;
}
#desk-first .df-head .df-v[data-f='close'] {
  color: var(--lit-text-2);
}
#desk-first .df-keys {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
  block-size: 32px;
  padding-inline: 14px;
}
#desk-first .df-keys i {
  inline-size: 48px;
  block-size: 23px;
  border-radius: 6px;
}
#desk-first .df-legend {
  flex: none;
  display: grid;
  align-content: start;
  gap: 9px;
  block-size: 42px;
  padding-inline: 14px;
  color: var(--lit-text-2);
  font-size: 11.5px;
}
#desk-first .df-legend b {
  color: var(--lit-text-1);
  font-weight: 400;
}
#desk-first[data-en] .df-legend b[data-k]::before {
  content: attr(data-k);
  margin-inline-end: 0.35em;
  color: var(--lit-text-2);
  font-weight: 400;
}
#desk-first[data-en] .df-legend b[data-k]::after {
  content: attr(data-v);
}
#desk-first:not([data-en]) .df-legend b[data-k]::before {
  content: attr(data-v);
}
#desk-first .df-plot {
  flex: 1 1 auto;
  border-block-end: 1px solid var(--lit-line);
}
#desk-first .df-foot {
  flex: none;
  display: grid;
  align-content: center;
  gap: 28px;
  block-size: 88px;
  padding-inline: 24px;
}
#desk-first .df-doors {
  position: fixed;
  inset: auto 12px 12px;
  display: flex;
  justify-content: space-around;
  align-items: center;
  block-size: 58px;
  border: 1px solid var(--lit-line-strong);
  border-radius: 999px;
  background: var(--lit-solid-bg);
}
#desk-first .df-doors i {
  inline-size: 18px;
  block-size: 18px;
  border-radius: 5px;
}
#desk-first .df-doors .df-here {
  inline-size: 69px;
  block-size: 46px;
  border-radius: 999px;
  background: var(--lit-text-1);
}
#desk-first .w18 {
  inline-size: 18px;
}
#desk-first .w33 {
  inline-size: 33px;
}
#desk-first .w34 {
  inline-size: 34px;
}
#desk-first .w46 {
  inline-size: 46px;
}
#desk-first .w47 {
  inline-size: 47px;
}
#desk-first .w53 {
  inline-size: 53px;
}
#desk-first .w54 {
  inline-size: 54px;
}
#desk-first .w64 {
  inline-size: 64px;
}
#desk-first .w74 {
  inline-size: 74px;
}
#desk-first .w90 {
  inline-size: 90px;
}
#desk-first .w92 {
  inline-size: 92px;
}
#desk-first .w96 {
  inline-size: 96px;
}
#desk-first .w150 {
  inline-size: 150px;
}
#desk-first .df-sq {
  inline-size: 12px;
  block-size: 12px;
  margin-inline-end: 6px;
  border-radius: 2px;
}
#desk-first .df-rule {
  inline-size: 1px;
  block-size: 44px;
  border-radius: 0;
  background: var(--lit-line);
}
#desk-first .df-icon {
  inline-size: 14px;
  block-size: 14px;
}
#desk-first .df-head .df-line {
  gap: 10px;
}
#desk-first .df-tools {
  gap: 30px;
}
#desk-first .df-tools .df-end {
  margin-inline-start: auto;
}
#desk-first .df-pill {
  inline-size: 36px;
  block-size: 18px;
  border-radius: 999px;
}
#desk-first .df-gap {
  margin-inline-start: 70px;
}
#desk-first .df-legend .df-line {
  gap: 10px;
}
`;

/** The frame: placeholders where the desk's words go; the script writes the market and its prices into data-v. */
const FRAME = `
<div id="desk-first" aria-hidden="true" inert>
  <div class="df-top">
    <i class="df-mark"></i><i class="df-chev"></i><i class="df-chip"></i><i class="df-dot df-end"></i><i class="df-dot"></i>
  </div>
  <div class="df-tabs"><i class="w34"></i><i class="w33"></i><i class="w53"></i><i class="w47"></i></div>
  <div class="df-ticker">
    <div class="df-line"><b class="df-v" data-f="symbol"></b><i class="w64"></i></div>
    <div class="df-line"><i class="w46"></i><i class="w150"></i></div>
  </div>
  <div class="df-panel">
    <div class="df-head">
      <div class="df-line">
        <i class="df-sq"></i><i class="df-rule"></i><i class="df-icon"></i><b class="df-v" data-f="symbol"></b><i class="df-rule"></i
        ><i class="w18"></i><span class="df-v" data-f="close"></span>
      </div>
      <div class="df-line df-tools">
        <i class="df-pill"></i><i class="df-icon df-end"></i><i class="df-icon"></i><i class="df-icon"></i><i class="df-icon"></i
        ><i class="df-icon"></i>
      </div>
    </div>
    <div class="df-keys"><i></i><i></i></div>
    <div class="df-legend">
      <div class="df-line">
        <b data-k="O" data-f="open"></b><b data-k="H" data-f="high"></b><b data-k="L" data-f="low"></b><b data-k="C" data-f="close"></b>
      </div>
      <div class="df-line"><i class="w74"></i><i class="w90"></i></div>
    </div>
    <div class="df-plot"></div>
    <div class="df-foot">
      <div class="df-line"><i class="w54"></i><i class="w96 df-gap"></i></div>
      <div class="df-line"><i class="w92"></i></div>
    </div>
  </div>
  <div class="df-doors"><i></i><i></i><i class="df-here"></i><i></i><i></i></div>
</div>
`;

/** CSS or markup with its comments and the space around tags and rules taken out. */
const tight = (text: string) =>
  text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s*([{};>])\s*/g, '$1')
    .trim();

/** The frame as the script puts it on the page (desk-first.test.ts reads it). */
export const FIRST_VIEW = { css: tight(FRAME_CSS), html: tight(FRAME) };

export const DESK_FIRST_SCRIPT = `(function () {
  var html = document.documentElement;
  var drop = function () {
    var frame = document.getElementById('desk-first');
    if (frame) frame.remove();
    var look = document.getElementById('desk-first-look');
    if (look) look.remove();
  };
  var path = location.pathname;
  try {
    if (${JSON.stringify([...DESK_PATHS])}.indexOf(path) < 0 || !window.matchMedia || !matchMedia(${JSON.stringify(PHONE_QUERY)}).matches || typeof fetch !== 'function') return;
    // the frame goes on the page before the body is parsed, so the first paint has it
    var look = document.createElement('style');
    look.id = 'desk-first-look';
    look.textContent = ${JSON.stringify(FIRST_VIEW.css)};
    document.head.appendChild(look);
    var holder = document.createElement('div');
    holder.innerHTML = ${JSON.stringify(FIRST_VIEW.html)};
    html.insertBefore(holder.firstChild, document.body);
    html.setAttribute('data-boot', 'desk');
    var over = null;
    var settle = function () {
      if (location.pathname !== path) return true;
      var root = document.getElementById('root');
      if (!root) return false;
      var desk = root.querySelector('[data-testid="perps-frame"]');
      if (desk) {
        var b = root.querySelector('[data-testid="venue-chart"] [data-testid="pc-ohlc"] b');
        if (b && /\\d/.test(b.textContent || '')) return true;
        var part = root.querySelector('.pd-phone[data-tab]');
        if (part && part.getAttribute('data-tab') !== 'chart') return true;
        if (over === null) over = performance.now();
        return performance.now() - over >= ${OVER_APP_MS};
      }
      // an error the app shows instead of the desk (the shell and the desk's own loading states hold none); any other
      // state before the desk's frame is the app still on its way, which the frame covers until FIRST_CAP_MS
      return !!root.querySelector('[role="alert"]');
    };
    var done = function () {
      if (html.getAttribute('data-boot') === 'desk') html.removeAttribute('data-boot');
      drop();
      removeEventListener('error', done, true);
      clearTimeout(cap);
      clearInterval(tick);
    };
    // a look every CHECK_MS, not one on every change to the page: the app's first render on a slow phone makes hundreds
    var tick = setInterval(function () {
      if (settle()) done();
    }, ${CHECK_MS});
    addEventListener('error', done, true);
    var cap = setTimeout(done, ${FIRST_CAP_MS});
  } catch (e) {
    html.removeAttribute('data-boot');
    drop();
    return;
  }
  var read = function (url) {
    var stop = typeof AbortController === 'function' ? new AbortController() : null;
    var wait = setTimeout(function () { if (stop) stop.abort(); }, ${READ_CAP_MS});
    return fetch(url, { credentials: 'omit', signal: stop ? stop.signal : undefined }).then(
      function (answer) { clearTimeout(wait); return answer.ok ? answer.json() : null; },
      function () { clearTimeout(wait); return null; }
    );
  };
  var view = {};
  try { view = JSON.parse(localStorage.getItem('intafaced.customer.view.v1') || '{}') || {}; } catch (e) {}
  var lang = typeof view.language === 'string' && view.language ? view.language : navigator.language || 'en';
  var places = function (tick) {
    var s = String(tick || '1'), at = s.indexOf('.');
    return at < 0 ? 0 : s.replace(/0+$/, '').length - at - 1;
  };
  var number = function (p) {
    try { return new Intl.NumberFormat(lang, { minimumFractionDigits: p, maximumFractionDigits: p }); }
    catch (e) { return new Intl.NumberFormat('en', { minimumFractionDigits: p, maximumFractionDigits: p }); }
  };
  var put = function (frame, field, text) {
    var at = frame.querySelectorAll('[data-f="' + field + '"]');
    for (var i = 0; i < at.length; i++) at[i].setAttribute('data-v', text);
  };
  var show = function (market, candle) {
    var frame = document.getElementById('desk-first');
    if (!frame || html.getAttribute('data-boot') !== 'desk') return;
    var f = number(places(market.tickSize));
    var money = function (v) { var n = Number(v); return isFinite(n) ? f.format(n) : '\u2014'; };
    put(frame, 'symbol', market.symbol);
    put(frame, 'open', money(candle.openPrice));
    put(frame, 'high', money(candle.highPrice));
    put(frame, 'low', money(candle.lowPrice));
    put(frame, 'close', money(candle.closePrice));
    if (/^en\\b/i.test(lang)) frame.setAttribute('data-en', '');
    frame.setAttribute('data-ready', '');
  };
  read('/api/v1/venue/chart-markets').then(function (list) {
    var rows = list && Array.isArray(list.value) ? list.value : [];
    var wanted = new URLSearchParams(location.search).get('symbol');
    var perps = rows.filter(function (m) { return m && m.kind === 'perpetual' && typeof m.symbol === 'string'; });
    var pick = perps.filter(function (m) { return m.symbol === wanted; })[0] || perps[0];
    if (!pick) return;
    return read('/api/v1/venue/chart-candles?' + new URLSearchParams({ symbol: pick.symbol, interval: '5m', limit: '1' })).then(function (got) {
      var candles = got && Array.isArray(got.value) ? got.value : [];
      if (candles.length) show(pick, candles[candles.length - 1]);
    });
  }).catch(function () {});
})();
`;
