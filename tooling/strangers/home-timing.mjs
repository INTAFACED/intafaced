// Only summarize public bundled function names and milliseconds. No raw trace or browser profile leaves this process.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

const dir = 'apps/customer/dist/assets';
const cache = new Map();
const asset = (url) => (typeof url === 'string' ? url.match(/\/assets\/([\w.-]+\.js)(?:\?|$)/)?.[1] : '');
function source(file, line) {
  if (!cache.has(file)) {
    const names = [];
    let region = '';
    const where = path.join(dir, file);
    if (fs.existsSync(where))
      for (const text of fs.readFileSync(where, 'utf8').split('\n')) {
        const match = text.match(/^\s*\/\/[# ]*region (.+)/);
        if (match) {
          region = match[1].includes('node_modules')
            ? match[1].split('/').at(-1)
            : match[1].split('src/next/').at(-1).split('/').slice(-2).join('/');
        }
        names.push(region);
      }
    cache.set(file, names);
  }
  return cache.get(file)[line] || file.replace(/-[\w-]{8}\.js$/, '.js');
}
function describe(f) {
  const file = asset(f.url);
  if (!file)
    return { name: ['(idle)', '(garbage collector)', '(program)'].includes(f.functionName) ? f.functionName : 'external', part: 'other' };
  const src = source(file, f.lineNumber);
  const fn = /^[\w$ .-]{1,72}$/.test(f.functionName) ? f.functionName : 'anonymous';
  const what = src + ' ' + fn;
  const part = /command\/|room-command|held-line|^(?:.* )?(?:fits|moneyLine|typedOf|createRoomCommand|namesOf|lineRow|makeGroups)$/.test(
    what,
  )
    ? 'commands'
    : /glass\/(?:found|palette)|(?:^| )Found$|^found-/.test(what)
      ? 'results'
      : /react|scheduler|beginWork|performUnitOfWork|completeWork|commitRoot|renderWithHooks|renderRoot|updateFunctionComponent|reconcileChildren/i.test(
            what,
          )
        ? 'react'
        : /first\/|glass\/home|HomePage|Home$/.test(what)
          ? 'home'
          : 'app';
  return { name: src + ':' + fn + ':' + (f.lineNumber + 1), part };
}
const add = (map, key, n) => (map[key] = (map[key] ?? 0) + n);
const top = (map, n = 10) =>
  Object.entries(map)
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([name, ms]) => [name, Math.round(ms)]);
function stacks(profile, origin) {
  const nodes = new Map(profile.nodes.map((n) => [n.id, n]));
  const parent = new Map();
  for (const n of profile.nodes) for (const child of n.children ?? []) parent.set(child, n.id);
  const memo = new Map();
  function expand(id) {
    if (!id) return [];
    if (!memo.has(id)) memo.set(id, [describe(nodes.get(id).callFrame), ...expand(parent.get(id))]);
    return memo.get(id);
  }
  let t = (profile.startTime - origin) / 1000;
  return profile.samples.map((id, i) => {
    const dt = profile.timeDeltas[i] / 1000;
    t += dt;
    return { t, stack: expand(id) };
  });
}
function cpu(samples, start, end) {
  const self = {},
    owner = {},
    groups = {},
    chain = {},
    inclusive = {};
  let count = 0;
  for (const { t, stack } of samples) {
    if (t < start || t >= end) continue;
    count++;
    const leaf = stack[0];
    add(self, leaf.name, 1);
    const app = stack.filter((f) => !['react', 'other'].includes(f.part));
    const first = app[0];
    const nearest = stack.find((f) => f.part !== 'other');
    const category =
      nearest?.part === 'react'
        ? 'react'
        : (app.find((f) => ['commands', 'results', 'home'].includes(f.part))?.part ?? nearest?.part ?? leaf.name);
    add(groups, category, 1);
    if (first) {
      add(owner, first.name, 1);
      add(
        chain,
        app
          .slice(0, 4)
          .map((f) => f.name.split(':')[1])
          .join('<'),
        1,
      );
    }
    for (const name of new Set(app.map((f) => f.name))) add(inclusive, name, 1);
  }
  return { count, groups, self: top(self), owner: top(owner), inclusive: top(inclusive), chain: top(chain, 6) };
}
const kind = (name) => {
  if (/^(Layout$|UpdateLayoutTree|PrePaint|Paint|Layerize|Commit|HitTest|ParseAuthorStyleSheet)/.test(name)) return name;
  if (/compile|EvaluateScript|evaluateModule|ParseHTML|ParseScript|produceCache/i.test(name)) return 'code';
  if (/^(MinorGC|MajorGC|V8\.GC|BlinkGC|CppGC)/.test(name)) return 'gc';
  if (/^(FunctionCall|TimerFire|RunMicrotasks|FireAnimationFrame|EventDispatch|FireIdleCallback|XHR|WebSocket|V8|v8|JSRoot)/.test(name))
    return 'script';
  return 'misc';
};
function timeline(events, start, end, keys) {
  const total = {},
    detail = {};
  // Clip and assign each interval to its innermost task. Gaps count as no main thread task.
  const mine = events.filter((e) => e.a < end && e.b > start);
  const stack = [];
  let prior = start,
    waiting = 0,
    dispatch = 0,
    busy = 0;
  const record = (to) => {
    if (to <= prior) return;
    const name = stack.at(-1)?.category ?? 'gap';
    add(total, name, to - prior);
    if (stack.length) add(detail, stack.at(-1).name, to - prior);
    for (let i = 1; i < keys.length; i++) {
      const shared = Math.max(0, Math.min(to, keys[i][0]) - Math.max(prior, keys[i - 1][2] ?? keys[i - 1][0]));
      if (name === 'gap') waiting += shared;
      else busy += shared;
    }
    prior = to;
  };
  for (const e of mine) {
    while (stack.length && stack.at(-1).b <= e.a) {
      record(stack.at(-1).b);
      stack.pop();
    }
    record(Math.max(e.a, start));
    const category = kind(e.name);
    stack.push({ ...e, category: category === 'misc' && stack.length ? stack.at(-1).category : category });
    if (e.name === 'EventDispatch' && ['keydown', 'keyup', 'input', 'keypress'].includes(e.type))
      dispatch += Math.max(0, Math.min(end, e.b) - Math.max(start, e.a));
  }
  while (stack.length) {
    const b = stack.at(-1).b;
    record(Math.min(b, end));
    stack.pop();
  }
  record(end);
  return {
    total: top(total, 20),
    events: top(detail, 12),
    driverGap: Math.round(waiting),
    betweenBusy: Math.round(busy),
    dispatch: Math.round(dispatch),
  };
}

export async function instrument(page, trial) {
  const cdp = await page.context().newCDPSession(page);
  const events = [];
  cdp.on('Tracing.dataCollected', ({ value }) => {
    for (const e of value) {
      if (e.name === 'home-clock' || (e.ph === 'X' && e.dur > 0)) {
        events.push({
          ts: e.ts,
          pid: e.pid,
          tid: e.tid,
          name: e.name,
          dur: e.dur,
          type: e.args?.data?.type,
          file: asset(e.args?.data?.url ?? e.args?.data?.fileName),
        });
      }
    }
  });
  await cdp.send('Tracing.start', {
    transferMode: 'ReportEvents',
    categories: 'devtools.timeline,v8,v8.execute,disabled-by-default-v8.compile,blink.user_timing,toplevel',
  });
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.setSamplingInterval', { interval: 500 });
  await cdp.send('Profiler.start');
  return async (measurements) => {
    const { profile } = await cdp.send('Profiler.stop');
    const done = new Promise((resolve) => cdp.once('Tracing.tracingComplete', resolve));
    await cdp.send('Tracing.end');
    await done;
    await cdp.detach();
    const { clock, files, frames } = await page.evaluate(() => ({
      clock: performance.getEntriesByName('home-clock')[0].startTime,
      files: performance
        .getEntriesByType('resource')
        .filter((x) => x.name.includes('/assets/') && x.name.endsWith('.js'))
        .map((e) => [e.name.split('/').at(-1), Math.round(e.startTime), Math.round(e.responseEnd), e.decodedBodySize]),
      frames: window.framesHome,
    }));
    const mark = events.find((e) => e.name === 'home-clock');
    assert.ok(mark);
    const origin = mark.ts - clock * 1000;
    const samples = stacks(profile, origin);
    const trace = events
      .filter((e) => e.pid === mark.pid && e.tid === mark.tid && e.dur)
      .map((e) => ({ ...e, a: (e.ts - origin) / 1000, b: (e.ts + e.dur - origin) / 1000 }))
      .sort((a, b) => a.a - b.a || b.b - a.b);
    const log = (k, obj) => console.log('[desk-test] profile', trial, k, JSON.stringify(obj));
    const first = measurements[0];
    if (!first) return;
    log('range', [samples[0].t, samples.at(-1).t, first.down, measurements.at(-1).after].map(Math.round));
    log(
      'files',
      files.filter(([name, a, b]) => /found|command/i.test(name) || (b > first.down - 80 && a <= first.after)),
    );
    log(
      'evaluated',
      trace
        .filter((e) => e.file && /evaluate|compile/i.test(e.name) && e.b > first.down - 80 && e.a <= first.after)
        .map((e) => [e.file, Math.round(e.a), Math.round(e.b), e.name])
        .slice(-35),
    );
    for (const [i, m] of measurements.entries()) {
      const label = i ? 'warm' : 'cold';
      for (const [phase, start, end] of [
        ['total', m.key, m.result],
        ['tail', m.lastInput, m.result],
        ['opening', m.down, m.key],
      ]) {
        log(label + '-' + phase, { ms: end - start, ...timeline(trace, start, end, m.digits), ...cpu(samples, start, end) });
      }
      log(
        label + '-frames',
        frames
          .filter(([a, d]) => a + d > m.down && a < m.after)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 10),
      );
    }
  };
}
