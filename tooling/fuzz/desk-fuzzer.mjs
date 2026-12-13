#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { BOMBADIL_DEFAULT_PROPERTIES, DESK_PROPERTIES, renderBombadilSpec, violationDedupKey } from './desk-invariants.mjs';
import { BOMBADIL_VERSION, ensureBombadil } from './install-bombadil.mjs';
import { assertHeadlessBrowserAllowed } from '../uiproof/playwright-browsers.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const START_ROUTES = ['/trade/spot/BTC-USDT', '/trade/futures', '/money', '/trade/orders', '/trade/positions', '/trade'];
const VIEWPORTS = [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
  { width: 1024, height: 768 },
];
const FUNDING = [
  ['USDT', '10000'],
  ['USDC', '10000'],
  ['BTC', '0.5'],
];

const HELP = `Usage: pnpm fuzz:desk [options]

Runs real Bombadil ${BOMBADIL_VERSION} against this checkout's running stack (pnpm local:stack verify launch), signed in
as a new verified, funded TEST person per segment, and writes fuzz-report.json.

Options:
  --minutes <n>          Bombadil minutes in all (default 10)
  --segment-minutes <n>  Minutes per segment; each segment signs a new TEST person in (default 5)
  --url <origin>         The running Customer app (default: this checkout's stack slot)
  --out <dir>            Report, Bombadil traces and violation pictures (default .verify/fuzz)
  --self-check           Run the spec against a page that breaks every desk property, and fail unless each fires
  --help                 Show this help
`;

export function parseFuzzArgs(argv) {
  const opts = { minutes: 10, segmentMinutes: 5, url: null, out: path.join(REPO_ROOT, '.verify', 'fuzz'), selfCheck: false, help: false };
  const num = (flag, v) => {
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) throw new Error(`${flag} needs a positive number`);
    return n;
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--self-check') opts.selfCheck = true;
    else if (a === '--minutes') opts.minutes = num(a, argv[++i]);
    else if (a === '--segment-minutes') opts.segmentMinutes = num(a, argv[++i]);
    else if (a === '--url') opts.url = argv[++i] ?? null;
    else if (a === '--out') opts.out = path.resolve(argv[++i] ?? opts.out);
    else throw new Error(`Unknown option: ${a}`);
  }
  return opts;
}

export function planSegments(minutes, segmentMinutes) {
  const out = [];
  for (let left = minutes, i = 0; left > 0; left -= segmentMinutes, i += 1)
    out.push({
      index: i,
      minutes: Math.min(segmentMinutes, left),
      route: START_ROUTES[i % START_ROUTES.length],
      viewport: VIEWPORTS[i % VIEWPORTS.length],
    });
  return out;
}

// External: Bombadil 0.8.1's --cookie refuses any Set-Cookie attribute but Domain, Path, Secure and HttpOnly.
export function bombadilCookie(c) {
  return [
    `${c.name}=${c.value}`,
    `Domain=${c.domain}`,
    `Path=${c.path || '/'}`,
    ...(c.secure ? ['Secure'] : []),
    ...(c.httpOnly ? ['HttpOnly'] : []),
  ].join('; ');
}

const req = createRequire(path.join(REPO_ROOT, 'package.json'));
const chromeExecutable = () => req('@playwright/test').chromium.executablePath();

async function signedInPerson(origin, index) {
  assertHeadlessBrowserAllowed();
  const stack = await import('../../apps/customer/tests/real-app/stack.mjs');
  const { localTestDeviceState } = await import('../scripts/local-test-facts.mjs');
  const { chromium } = req('@playwright/test');
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ baseURL: origin });
    await context.addCookies(localTestDeviceState().cookies);
    const page = await context.newPage();
    const who = stack.testPerson(`fuzz${index}`);
    const trading = await stack.signUpInBrowser(page, who, { landing: '/trade/spot/BTC-USDT' });
    const desk = await import('../../apps/customer/tests/real-app/desk.mjs');
    await desk.verify(page, who);
    await desk.signIn(page, who);
    const funded = FUNDING.map(([asset, amount]) => {
      const { tx } = stack.fund(who.email, asset, amount);
      if (!tx) throw new Error(`funding ${amount} ${asset} for ${who.handle} posted no ledger tx`);
      return `${amount} ${asset}`;
    });
    const host = new URL(origin).hostname;
    const cookies = (await context.cookies()).filter((c) => c.domain.replace(/^\./, '') === host);
    if (!cookies.some((c) => c.httpOnly)) throw new Error(`${who.handle} signed up but the browser holds no session cookie for ${host}`);
    return { handle: who.handle, trading: trading?.state ?? null, funded, cookies: cookies.map(bombadilCookie) };
  } finally {
    await browser.close();
  }
}

function runBombadil(bin, args, logFile) {
  return new Promise((resolve, reject) => {
    const log = fs.createWriteStream(logFile);
    const child = spawn(bin, args, { env: { ...process.env, CHROME: chromeExecutable() }, stdio: ['ignore', 'pipe', 'pipe'] });
    for (const s of [child.stdout, child.stderr]) {
      s.pipe(log, { end: false });
      s.pipe(process.stdout, { end: false });
    }
    child.on('error', reject);
    child.on('close', (code) => log.end(() => resolve(code ?? 1)));
  });
}

function bombadilArgs({ origin, spec, trace, minutes, viewport, cookies = [] }) {
  return [
    'browser',
    'test',
    '--headless',
    ...(process.platform === 'linux' ? ['--no-sandbox'] : []),
    '--time-limit',
    `${Math.round(minutes * 60)}s`,
    '--width',
    String(viewport.width),
    '--height',
    String(viewport.height),
    '--output-path',
    trace,
    '--output-path-overwrite',
    ...cookies.flatMap((c) => ['--cookie', c]),
    origin,
    spec,
  ];
}

function readTrace(bin, trace) {
  if (!fs.existsSync(trace)) return [];
  const out = spawnSync(bin, ['trace', '--json', trace], { encoding: 'utf8', maxBuffer: 1 << 30 });
  if (out.status !== 0) throw new Error(`bombadil trace ${trace} exited ${out.status}: ${out.stderr}`);
  return out.stdout
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}

export function describeAction(action) {
  if (action == null) return '(start)';
  if (typeof action === 'string') return action;
  const [kind, body] = Object.entries(action)[0];
  const f = body?.fingerprint;
  if (f) return `${kind} <${f.tag}> ${JSON.stringify(f.text_content ?? f.accessible_name ?? f.href ?? '')}`;
  if (kind === 'TypeText') return `TypeText ${JSON.stringify(String(body.text).slice(0, 40))}`;
  return `${kind} ${JSON.stringify(body)}`.slice(0, 120);
}

function violationDetail(v) {
  const inner = Object.values(v.violation ?? {})[0];
  const leaf = inner?.violation ? Object.values(inner.violation)[0] : inner;
  const snaps = (leaf?.snapshots ?? []).map((s) => `${s.name} = ${JSON.stringify(s.value)}`.slice(0, 400));
  return [leaf?.condition ?? '', ...snaps].filter(Boolean).join('; ');
}

export function summarizeTrace(traceLines, { segment, viewport }) {
  const vp = `${viewport.width}x${viewport.height}`;
  const pathOf = (url) => {
    try {
      return new URL(url).pathname;
    } catch {
      return url;
    }
  };
  const states = traceLines.filter((s) => s?.metadata?.state);
  const steps = states.map((s) => ({
    step: s.index,
    action: describeAction(s.metadata.action),
    url: pathOf(s.metadata.state.url ?? ''),
    viewport: vp,
  }));
  const violations = [];
  states.forEach((s, at) => {
    for (const v of s.metadata.violations ?? []) {
      const record = {
        engine: 'bombadil',
        segment,
        step: s.index,
        url: s.metadata.state.url ?? '',
        viewport: vp,
        action: steps[at].action,
        invariants: [{ invariant: v.name, detail: violationDetail(v) }],
        minimalTrace: steps.slice(Math.max(0, at - 5), at + 1),
      };
      record.dedupKey = violationDedupKey(record);
      violations.push(record);
    }
  });
  const t = states.map((s) => s.metadata.timestamp).filter(Number.isFinite);
  const signedIn = states.filter((s) => s.metadata.snapshots?.some((x) => x.name === 'signedInShell' && x.value === true)).length;
  return {
    minutes: t.length > 1 ? (Math.max(...t) - Math.min(...t)) / 60e6 : 0,
    actions: Math.max(0, states.length - 1),
    signedInStates: signedIn,
    states: states.length,
    routes: [...new Set(steps.map((x) => x.url))],
    violations,
  };
}

function writeReport(out, report) {
  const file = path.join(out, 'fuzz-report.json');
  fs.writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`);
  return file;
}

async function liveRun(opts, bin, spec) {
  let origin = opts.url;
  if (!origin) origin = (await import('../scripts/local-test-facts.mjs')).stackUrl('customer');
  const answer = await fetch(origin).catch((e) => ({ ok: false, status: e.cause?.code ?? e.message }));
  if (!answer.ok)
    throw new Error(
      `no running Customer app at ${origin} (${answer.status}): start this checkout's stack first (pnpm local:stack verify launch)`,
    );
  const segments = [];
  const violations = [];
  for (const plan of planSegments(opts.minutes, opts.segmentMinutes)) {
    const person = await signedInPerson(origin, plan.index);
    process.stdout.write(
      `fuzz:desk segment ${plan.index}: ${person.handle} (trading checks ${person.trading}, funded ${person.funded.join(', ')}), ${plan.minutes} min at ${plan.viewport.width}x${plan.viewport.height} from ${plan.route}\n`,
    );
    const trace = path.join(opts.out, `segment-${plan.index}.bin`);
    const exitCode = await runBombadil(
      bin,
      bombadilArgs({
        origin: new URL(plan.route, origin).toString(),
        spec,
        trace,
        minutes: plan.minutes,
        viewport: plan.viewport,
        cookies: person.cookies,
      }),
      path.join(opts.out, `segment-${plan.index}.log`),
    );
    const sum = summarizeTrace(readTrace(bin, trace), { segment: plan.index, viewport: plan.viewport });
    segments.push({
      index: plan.index,
      person: person.handle,
      start: plan.route,
      viewport: `${plan.viewport.width}x${plan.viewport.height}`,
      exitCode,
      minutes: sum.minutes,
      actions: sum.actions,
      signedInStates: sum.signedInStates,
      states: sum.states,
      routes: sum.routes,
      violations: sum.violations.length,
    });
    violations.push(...sum.violations);
  }
  const unique = new Map();
  for (const v of violations) if (!unique.has(v.dedupKey)) unique.set(v.dedupKey, v);
  for (const v of unique.values()) {
    const dir = path.join(opts.out, 'pictures', `segment-${v.segment}`);
    fs.mkdirSync(dir, { recursive: true });
    spawnSync(bin, ['trace', '--state', String(v.step), '--screenshots', dir, path.join(opts.out, `segment-${v.segment}.bin`)], {
      stdio: 'ignore',
    });
    v.screenshot = path.relative(opts.out, path.join(dir, `${v.step}.jpeg`));
  }
  return {
    engine: 'bombadil',
    bombadilVersion: BOMBADIL_VERSION,
    origin,
    properties: [...DESK_PROPERTIES, ...BOMBADIL_DEFAULT_PROPERTIES],
    bombadilMinutes: Number(segments.reduce((n, s) => n + s.minutes, 0).toFixed(2)),
    actions: segments.reduce((n, s) => n + s.actions, 0),
    states: segments.reduce((n, s) => n + s.states, 0),
    signedInStates: segments.reduce((n, s) => n + s.signedInStates, 0),
    visitedRoutes: [...new Set(segments.flatMap((s) => s.routes))].sort(),
    segments,
    erroredSegments: segments.filter((s) => s.exitCode !== 0 && s.exitCode !== 2).length,
    violationCount: violations.length,
    uniqueViolationCount: unique.size,
    uniqueViolations: [...unique.values()],
    violations,
  };
}

const BROKEN_PAGE = `<!doctype html><html><body><h1>Self-check desk</h1><p>Mark price NaN USDC</p><p>Something went wrong</p>
<div style="width:3000px">wide row</div><img src="/missing.png" width="40" height="40" alt="broken">
<a href="/empty">empty room</a></body></html>`;

async function selfCheck(opts, bin, spec) {
  const server = http.createServer((q, s) => {
    if (q.url === '/missing.png') return s.writeHead(404).end();
    s.writeHead(200, { 'content-type': 'text/html' }).end(q.url === '/empty' ? '<!doctype html><html><body></body></html>' : BROKEN_PAGE);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const trace = path.join(opts.out, 'self-check.bin');
    const viewport = VIEWPORTS[0];
    const code = await runBombadil(
      bin,
      bombadilArgs({ origin: `http://127.0.0.1:${server.address().port}/`, spec, trace, minutes: 0.5, viewport }),
      path.join(opts.out, 'self-check.log'),
    );
    const fired = new Set(summarizeTrace(readTrace(bin, trace), { segment: 0, viewport }).violations.map((v) => v.invariants[0].invariant));
    const missing = DESK_PROPERTIES.filter((p) => !fired.has(p));
    process.stdout.write(
      `fuzz:desk self-check: Bombadil exited ${code}; fired ${[...fired].sort().join(', ') || 'nothing'}${missing.length ? `; NOT fired: ${missing.join(', ')}` : ''}\n`,
    );
    return missing.length === 0 && code === 2 ? 0 : 1;
  } finally {
    server.close();
  }
}

async function main() {
  const opts = parseFuzzArgs(process.argv.slice(2));
  if (opts.help) return process.stdout.write(HELP);
  fs.mkdirSync(opts.out, { recursive: true });
  const spec = path.join(opts.out, 'desk.bombadil.ts');
  fs.writeFileSync(spec, renderBombadilSpec());
  const bin = await ensureBombadil();
  if (opts.selfCheck) process.exit(await selfCheck(opts, bin, spec));
  const report = await liveRun(opts, bin, spec);
  const file = writeReport(opts.out, report);
  process.stdout.write(
    `fuzz:desk (bombadil ${report.bombadilVersion}): ${report.bombadilMinutes} Bombadil minutes on ${report.origin}, ${report.actions} actions (${report.signedInStates} of ${report.states} states in the signed-in shell), ${report.visitedRoutes.length} routes, ${report.segments.length} segments (${report.erroredSegments} errored), ${report.violationCount} violations (${report.uniqueViolationCount} unique)\n  report: ${file}\n`,
  );
  for (const v of report.uniqueViolations)
    process.stdout.write(
      `  VIOLATION ${v.dedupKey} (segment ${v.segment} state ${v.step}, after ${v.action}): ${v.invariants[0].detail.slice(0, 300)}\n`,
    );
  process.exit(report.violationCount > 0 || report.erroredSegments > 0 || report.actions === 0 ? 1 : 0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  main().catch((err) => {
    process.stderr.write(`fuzz:desk error: ${err.stack ?? err.message}\n`);
    process.exit(1);
  });
}
