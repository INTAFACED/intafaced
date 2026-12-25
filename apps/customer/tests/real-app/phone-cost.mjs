// Instrument the in-process Playwright dispatcher. No action arguments, page content,
// protocol traffic, or call logs are recorded. Only numeric totals leave the worker.
const fields = [
  'coastFrames',
  'coastPast3s',
  'coastPast10s',
  'coastCapped',
  'coastElapsed',
  'coastSimulation',
  'coastEnd',
  'coastEndMs',
  'sheetBlur',
  'gpuMasked',
  'depthOff',
  'flow0',
  'flow1',
  'flow2',
  'flow3',
  'gap0',
  'gap1',
  'gap2',
  'gap3',

  'phone',
  'phoneLayoutMs',
  'sheet',
  'sheetLayoutMs',
  'pool',
  'bare',
  'software',
  'liquid',
  'liquidFlow',
  'liquidMs',
  'heldPaint',
  'lens',
  'lensMs',
  'copyMs',
  'lensSheet',
  'lensDock',
  'lensFrames',
  'lensReadMs',
  'sheetMoves',
  'sheetIntendedMs',
  'sheetElapsedMs',
  'screenBlur',
  'frames0',
  'ms0',
  'frames1',
  'ms1',
  'frames2',
  'ms2',
  'frames3',
  'ms3',
];
const action = () => ({
  calls: 0,
  elapsed: 0,
  locate: 0,
  stable: 0,
  scroll: 0,
  hitTest: 0,
  input: 0,
  tail: 0,
  retries: 0,
  unstable: 0,
  intercepted: 0,
  checks: 0,
  below500: 0,
  above3000: 0,
});
export function observe(context) {
  const result = { tap: action(), click: action() };
  const metrics = Object.fromEntries(fields.map((k) => [k, 0]));
  const pageTotals = (event) => {
    if (event.type() !== 'info') return;
    const message = event.text();
    if (!message.startsWith('PHONECOUNTS ')) return;
    try {
      const row = JSON.parse(message.slice(12));
      for (const k of fields) if (Number.isFinite(row[k])) metrics[k] += row[k];
    } catch {}
  };
  context.on('console', pageTotals);
  const impl = context._connection.toImpl?.(context);
  const pending = new WeakMap();
  function phase(s, next) {
    const now = performance.now();
    s.total[s.phase] += now - s.mark;
    s.mark = now;
    s.phase = next;
  }
  const listen = {
    onBeforeCall({ metadata: m }) {
      if (m.method !== 'click' && m.method !== 'tap') return;
      const total = result[m.method];
      total.calls++;
      const now = performance.now();
      pending.set(m, { total, start: now, mark: now, phase: 'locate' });
    },
    onCallLog(_object, m, _name, line) {
      const s = pending.get(m);
      if (!s) return;
      if (line === '  waiting for element to be visible, enabled and stable') {
        s.total.checks++;
        phase(s, 'stable');
      } else if (line === '  scrolling into view if needed') phase(s, 'scroll');
      else if (line === '  done scrolling') phase(s, 'hitTest');
      else if (line === '  performing tap action' || line === '  performing click action') phase(s, 'input');
      else if (line === '  tap action done' || line === '  click action done') phase(s, 'tail');
      else if (line === '  element is not stable') s.total.unstable++;
      else if (line.endsWith(' intercepts pointer events')) s.total.intercepted++;
      else if (line.startsWith('retrying ')) s.total.retries++;
    },
    onAfterCall({ metadata: m }) {
      const s = pending.get(m);
      if (!s) return;
      phase(s, 'tail');
      const t = s.mark - s.start;
      s.total.elapsed += t;
      if (t < 500) s.total.below500++;
      if (t > 3000) s.total.above3000++;
      pending.delete(m);
    },
  };
  impl?.instrumentation.addListener(listen, impl);
  return () => {
    context.off('console', pageTotals);
    impl?.instrumentation.removeListener(listen);
    for (const [name, group] of Object.entries({ ...result, metrics })) {
      console.log('PHONE_TOTAL ' + name + ' ' + JSON.stringify(group, (_k, v) => (typeof v === 'number' ? Math.round(v) : v)));
    }
  };
}
