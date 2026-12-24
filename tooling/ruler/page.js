/* RULER (branch only, never merged). Runs in the page before the app: counts what React draws, long tasks, and when each figure stands. */
(() => {
  const R = (window.__ruler = { commits: 0, drawn: 0, deep: false, long: [], frames: [], muts: 0 });
  const Function_ = new Set([0, 11, 15, 1]);
  const walk = (next, prev) => {
    if (next === prev) return;
    if (Function_.has(next.tag) && next.flags & 1) {
      R.drawn += 1;
      if (R.names) {
        const t = next.type,
          name = (typeof t === 'function' ? t.name : (t?.type?.name ?? t?.render?.name)) || '?';
        R.names[name] = (R.names[name] ?? 0) + 1;
      }
    }
    if (prev && next.child === prev.child) return;
    for (let c = next.child; c; c = c.sibling) walk(c, c.alternate);
  };
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    renderers: new Map(),
    supportsFiber: true,
    isDisabled: false,
    inject: () => 1,
    onCommitFiberUnmount() {},
    onPostCommitFiberRoot() {},
    onScheduleFiberRoot() {},
    checkDCE() {},
    onCommitFiberRoot(_id, root) {
      R.commits += 1;
      if (R.deep) walk(root.current, root.current.alternate);
    },
  };
  try {
    new PerformanceObserver((list) => {
      for (const one of list.getEntries()) R.long.push([Math.round(one.startTime), Math.round(one.duration)]);
    }).observe({ type: 'longtask', buffered: true });
  } catch {}
  // From the press to the next picture, as the browser itself measures it.
  R.events = [];
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries())
        if (e.interactionId) R.events.push({ what: e.name, at: Math.round(e.startTime), ms: Math.round(e.duration), work: Math.round(e.processingEnd - e.processingStart), waited: Math.round(e.processingStart - e.startTime) }); // prettier-ignore
    }).observe({ type: 'event', durationThreshold: 16, buffered: true });
  } catch {}
  // What still loads says so: the words of the screens, and the marks they draw in place of a figure.
  const WAITS =
    /^(…|\.\.\.|—|–|Loading\b.*|Reading\b.*|Still (reading|checking|adding|counting)\b.*|Not answered yet.*|Working it out.*|Looking\b.*|Checking\b.*)$/i;
  const DIGIT = /\d/;
  R.watch = (every = 50) => {
    const seen = new Map();
    const look = () => {
      const root = document.getElementById('root');
      if (!root) return;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let digits = 0;
      const waits = [];
      const texts = new Set();
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const text = n.data.trim();
        if (!text) continue;
        // only what a person sees: a room of the phone that isn't open, and what lies below the edge, is no figure they wait for
        const own = n.parentElement;
        if (!own?.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true })) continue;
        const b = own.getBoundingClientRect();
        if (b.bottom <= 0 || b.right <= 0 || b.top >= innerHeight || b.left >= innerWidth) continue;
        if (DIGIT.test(text)) {
          digits += 1;
          // the figure's own place in words: what stands before it, so that a price that moves stays the same figure
          texts.add(text);
        } else if (WAITS.test(text)) {
          const place = own.closest('section, article, [aria-label], [role="region"], li, button');
          waits.push(
            `${text.slice(0, 40)} @ ${(place?.getAttribute('aria-label') ?? place?.textContent ?? '').replace(/\s+/g, ' ').slice(0, 30)}`,
          );
        }
      }
      const busy = [...root.querySelectorAll('[aria-busy="true"], [data-loading], .skeleton, .ghost, .wait')].filter((el) => {
        const b = el.getBoundingClientRect();
        return (
          b.width > 0 &&
          b.bottom > 0 &&
          b.right > 0 &&
          b.top < innerHeight &&
          b.left < innerWidth &&
          el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
        );
      }).length;
      const last = R.frames.at(-1);
      const now = Math.round(performance.now());
      if (!last || last.digits !== digits || last.busy !== busy || last.waits.join() !== waits.join())
        R.frames.push({ t: now, digits, busy, waits });
      for (const text of texts) if (!seen.has(text)) seen.set(text, now);
    };
    R.seen = seen;
    R.timer = setInterval(look, every);
  };
  try {
    if (sessionStorage.getItem('ruler-time')) R.watch();
  } catch {}
})();
