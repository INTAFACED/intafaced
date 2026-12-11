import { DESK_PATHS } from './desk-paths';

/**
 * The desk's first view on a phone: a lighter first screen, the desk's key prices first and its chart a moment later, so
 * the desk opens on a slow phone well before its code has arrived. index.html carries the frame (`#desk-first`): the
 * desk's phone layout drawn with the kit's tokens, its words as placeholders. On the desk's addresses at phone width this
 * script shows it, reads the opening market's newest candle from the venue's two public chart reads, and writes the
 * market and its prices into it, so the desk's key prices are on screen while the app's code is still on its way. The
 * app is never held back: it downloads, runs and draws in #root under the frame, at its full size.
 *
 * The frame leaves once the app's own desk shows its live price (the chart's legend holds a number), or its phone part
 * is not the chart, or OVER_APP_MS after the app's desk frame is drawn, or once #root shows an error; on the address
 * changing, on any error event, and after FIRST_CAP_MS at the latest. It never takes a press (pointer-events: none), is hidden from assistive
 * technology, and draws its figures through CSS (`content: attr(data-v)`), so no page selector by text, role or test id
 * ever finds a second copy outside #root.
 *
 * It reads only what the venue publishes to everyone, sends no token and keeps nothing.
 */
const FIRST_CAP_MS = 10000;
/** The longest each of its two reads may take: past it the frame stays a frame and the app's own reads draw the prices. */
const READ_CAP_MS = 5000;
/** How long the frame may stay over the app's own desk frame before it goes anyway. */
const OVER_APP_MS = 1500;
/** The phone width the app draws its phone desk at (index.html's frames, the kit's 48rem phone break). */
const PHONE_QUERY = '(max-width: 47.99rem)';

export const DESK_FIRST_SCRIPT = `(function () {
  var html = document.documentElement;
  var drop = function () {
    var go = function () {
      var frame = document.getElementById('desk-first');
      if (frame) frame.remove();
    };
    if (document.readyState === 'loading') addEventListener('DOMContentLoaded', go);
    else go();
  };
  var path = location.pathname;
  try {
    if (${JSON.stringify([...DESK_PATHS])}.indexOf(path) < 0 || !window.matchMedia || !matchMedia(${JSON.stringify(PHONE_QUERY)}).matches || typeof fetch !== 'function') return drop();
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
      watch.disconnect();
      removeEventListener('error', done, true);
      clearTimeout(cap);
      clearInterval(tick);
    };
    var check = function () {
      if (settle()) done();
    };
    var watch = new MutationObserver(check);
    watch.observe(document, { childList: true, subtree: true, characterData: true });
    var tick = setInterval(check, 250);
    addEventListener('error', done, true);
    var cap = setTimeout(done, ${FIRST_CAP_MS});
  } catch (e) {
    html.removeAttribute('data-boot');
    return drop();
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
