// Runs in the page before anything of the app: the clock of the recording, and what stands when.
((then) => {
  const shift = then - Date.now(), D = Date, now = D.now.bind(D);
  window.Date = class extends D { constructor(...a) { a.length ? super(...a) : super(now() + shift); } static now() { return now() + shift; } };
  const m = (window.__m = { at: {} });
  const mark = (name) => { if (m.at[name] === undefined) { m.at[name] = performance.now(); requestAnimationFrame(() => setTimeout(() => (m.at[name + ' seen'] = performance.now()))); } };
  new PerformanceObserver((l) => l.getEntries().forEach((e) => (m.at[e.name] = e.startTime))).observe({ type: 'paint', buffered: true });
  new PerformanceObserver((l) => l.getEntries().forEach((e) => (m.at.lcp = e.startTime, m.lcpIs = (e.element?.tagName ?? '') + ' ' + e.size))).observe({ type: 'largest-contentful-paint', buffered: true });
  new PerformanceObserver((l) => l.getEntries().forEach((e) => { m.shift = (m.shift ?? 0) + e.value; })).observe({ type: 'layout-shift', buffered: true });
  const r2 = (n) => Math.round(n * 100) / 100;
  window.__collect = (root) => {
    const out = [], box = (r) => [r2(r.x), r2(r.y), r2(r.width), r2(r.height)];
    for (const one of root.querySelectorAll('.topbar,.foot,.box:not([hidden]),svg,img,.panel,.active,select,.ring,kbd,.dot')) {
      if (!one.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const b = box(one.getBoundingClientRect());
      if (!b[2]) continue;
      const s = getComputedStyle(one);
      out.push({ is: one.matches('svg') ? 'svg ' + one.querySelector('path')?.getAttribute('d')?.slice(0, 40) : one.matches('.box') ? 'box ' + one.dataset.box : one.tagName + '.' + one.getAttribute('class')?.trim().split(' ')[0], b, look: [s.color, s.backgroundColor, s.boxShadow, s.borderRadius].join(' ') });
    }
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      if (!n.data.trim() || !n.parentElement?.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      if (n.parentElement.closest('option,style')) continue;
      const range = document.createRange(); range.selectNodeContents(n);
      const s = getComputedStyle(n.parentElement), b = box(range.getBoundingClientRect());
      if (b[2]) out.push({ is: 'text ' + n.data.trim(), b, look: [s.color, s.fontSize, s.fontWeight, s.fontFamily].join(' ') });
    }
    return out;
  };
  // The frame lies in a shadow tree, so it says itself when it stands (`performance.mark`).
  new PerformanceObserver((l) => l.getEntries().forEach((e) => {
    const name = { 'desk-frame': 'frame', 'desk-frame-words': 'words', 'desk-frame-over': 'over', 'desk-frame-last': 'last', 'desk-frame-last-over': 'last over' }[e.name];
    if (name) { m.at[name] = e.startTime; requestAnimationFrame(() => setTimeout(() => (m.at[name + ' seen'] = performance.now()))); }
  })).observe({ type: 'mark', buffered: true });
  new MutationObserver(() => {
    const desk = document.querySelector('#root .summit');
    if (desk) mark('desk');
    if (desk && !desk.querySelector('.box:not([hidden]) > .boxHost > .pending')) { mark('whole'); if (!__LIGHT__ && !m.real) m.real = window.__collect(desk); }
    if (desk?.querySelector('.chart canvas')) mark('canvas');
    if (desk?.querySelector('.ohlc')) mark('candles');
    if (/\d[\d,]*\.\d\d/.test(desk?.querySelector('.box[data-box^=account]')?.textContent ?? '')) mark('money');
    if (/\d/.test(desk?.querySelector('.box[data-box^=positions] tbody, .box[data-box^=positions] .rows')?.textContent ?? '')) mark('rows');
    if (/\d/.test(desk?.querySelector('.box[data-box^=watchlist]')?.textContent.replace('24h', '') ?? '')) mark('watch');
  }).observe(document, { childList: true, subtree: true, characterData: true });
})(__THEN__);
