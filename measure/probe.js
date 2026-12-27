(() => {
  // the clock of the recording, so that its prices are as fresh as they were
  const shift = __AT__ - Date.now(),
    D = Date,
    now = D.now.bind(D);
  window.Date = class extends D {
    constructor(...a) {
      a.length ? super(...a) : super(now() + shift);
    }
    static now() {
      return now() + shift;
    }
  };
  const ahead = !!document.prerendering,
    all = [],
    log = (what, x) => all.push([Math.round(performance.now() * 10) / 10, what, x]);
  let changed = null;
  const send = (kind) =>
    fetch('/__probe', {
      method: 'POST',
      body: JSON.stringify({
        kind,
        ahead,
        activation: performance.getEntriesByType('navigation')[0]?.activationStart ?? 0,
        changed,
        all,
        canvases: document.querySelectorAll('canvas').length,
        screen: [screen.width, screen.height, innerWidth, innerHeight, devicePixelRatio].join('/'),
        text: (document.body?.innerText ?? '').length,
        sheets: [...document.querySelectorAll('canvas')].map((c) => {
          const b = c.closest('.box'),
            r = c.getBoundingClientRect();
          return [
            (b?.getAttribute('aria-label') ?? b?.className ?? '').slice(0, 40),
            c.parentElement.className,
            c.width,
            c.height,
            Math.round(r.x),
            Math.round(r.y),
            Math.round(r.width),
          ].join(' ');
        }),
        boxes: [...document.querySelectorAll('.box')].map((b) =>
          [b.getAttribute('aria-label') ?? b.className, b.innerText.length].join(' '),
        ),
        words: document.body?.innerText,
      }),
    });
  for (const type of ['paint', 'largest-contentful-paint', 'long-animation-frame', 'longtask', 'layout-shift'])
    try {
      new PerformanceObserver((l) => {
        for (const e of l.getEntries()) {
          if (type === 'layout-shift') {
            log(type, [e.value, e.sources?.slice(0, 3).map((s) => s.node?.className ?? s.node?.nodeName)]);
            continue;
          }
          const j = e.toJSON();
          if (type === 'largest-contentful-paint') {
            log(type, [e.startTime, e.size, e.element?.className]);
            continue;
          }
          log(
            type,
            type === 'long-animation-frame'
              ? {
                  start: j.startTime,
                  dur: j.duration,
                  render: j.renderStart,
                  layout: j.styleAndLayoutStart,
                  painted: j.paintTime,
                  shown: j.presentationTime,
                  scripts: e.scripts.map((s) => [
                    Math.round(s.startTime),
                    Math.round(s.duration),
                    Math.round(s.forcedStyleAndLayoutDuration),
                    s.invokerType,
                    s.invoker,
                    s.sourceFunctionName,
                    s.sourceURL.split('/').pop() + ':' + s.sourceCharPosition,
                  ]),
                }
              : [j.name, j.startTime, j.duration],
          );
        }
      }).observe({ type, buffered: true });
    } catch {}
  let last = performance.now();
  try {
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) last = Math.max(last, e.startTime + e.duration);
    }).observe({ type: 'longtask' });
  } catch {}
  document.addEventListener(
    'prerenderingchange',
    () => {
      changed = performance.now();
      void send('changed');
      performance.mark('ff-seen');
      requestAnimationFrame(() => {
        log('frame', 1);
        const c = new MessageChannel();
        c.port1.onmessage = () => log('after frame', 1);
        c.port2.postMessage(0);
        requestAnimationFrame(() => log('frame', 2));
      });
      setTimeout(() => {
        try {
          void send('seen');
        } catch (e) {
          fetch('/__probe', { method: 'POST', body: JSON.stringify({ kind: 'error', all: [], why: String(e.stack) }) });
        }
      }, 5000);
    },
    { once: true },
  );
  const t = setInterval(() => {
    if (performance.now() - last > 2500 && document.querySelectorAll('canvas').length > 3 && performance.now() > 4000) {
      clearInterval(t);
      send('ready');
    }
  }, 200);
  if (ahead) {
    let was = '';
    const see = () => {
      const at = Math.round(performance.now());
      const now =
        [...document.querySelectorAll('canvas')]
          .filter((c) => c.closest('.box'))
          .map((c) => c.width)
          .join(',') +
        ' rows ' +
        document.querySelectorAll('.box tr, .box [data-market]').length +
        ' text ' +
        (document.body?.innerText ?? '').length;
      if (now !== was) {
        was = now;
        log('stands', now);
      }
      if (changed === null) {
        const c = new MessageChannel();
        c.port1.onmessage = () => {};
      }
    };
    setInterval(see, 50);
    let t0 = performance.now(),
      n = 0;
    const tick = () => {
      const t1 = performance.now();
      if (n++ < 60) log('timer', Math.round(t1 - t0));
      t0 = t1;
      if (changed === null) setTimeout(tick, 40);
    };
    setTimeout(tick, 40);
  }
  send('begins');
  if (!ahead) setTimeout(() => send('cold'), 12000);
})();
