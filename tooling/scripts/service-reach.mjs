import { appendFileSync, existsSync, mkdirSync } from 'node:fs';
import { Session } from 'node:inspector';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const CODE_REACH_ENV = 'INTAFACED_CODE_REACH';
export const TICK_MS = 500;
const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const SELF = fileURLToPath(import.meta.url);
const NAME = /^[a-z][a-z0-9-]{0,39}$/;
const BUILT = /^services\/(svc-[a-z0-9-]+)\/dist\/([A-Za-z0-9._@/-]+)\.js$/;

export const codeReachDir = (state) => path.join(state, 'logs', 'code');

export const STACK_CODE_REACH_ENV = 'LOCAL_STACK_CODE_REACH';

export function nodeServiceReach(dir, name, env, stackEnv = process.env) {
  if (!NAME.test(String(name))) throw new Error(`not a service name: ${name}`);
  if (stackEnv[STACK_CODE_REACH_ENV] === 'off') return { flags: [], env };
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return { flags: ['--import', pathToFileURL(SELF).href], env: { ...env, [CODE_REACH_ENV]: path.join(dir, `${name}.jsonl`) } };
}

export function sourceOf(url, root = ROOT, exists = existsSync) {
  let file;
  try {
    file = fileURLToPath(String(url));
  } catch {
    return null;
  }
  const rel = path.relative(root, file).split(path.sep).join('/');
  const m = BUILT.exec(rel);
  if (!m || m[2].split('/').includes('..')) return null;
  const src = `services/${m[1]}/src/${m[2]}.ts`;
  return exists(path.join(root, src)) ? src : null;
}

export function ranFiles(result, toSource = sourceOf) {
  const out = new Set();
  for (const s of result ?? []) {
    if (!(s.functions ?? []).some((f) => f.ranges?.[0]?.count > 0)) continue;
    const src = toSource(s.url);
    if (src) out.add(src);
  }
  return [...out].sort();
}

export function startCodeReach(out, { now = Date.now, tick = TICK_MS, toSource = sourceOf } = {}) {
  const session = new Session();
  session.connect();
  const post = (method, params) => {
    let err = null;
    let res = null;
    session.post(method, params, (e, r) => {
      err = e;
      res = r;
    });
    if (err) throw err;
    return res;
  };
  const pid = process.pid;
  const write = (o) => appendFileSync(out, `${JSON.stringify({ pid, ...o })}\n`);
  let on = true;
  post('Profiler.enable');
  post('Profiler.startPreciseCoverage', { callCount: true, detailed: false });
  let from = now();
  write({ start: from });
  const take = () => {
    if (!on) return;
    try {
      const to = now();
      const files = ranFiles(post('Profiler.takePreciseCoverage')?.result, toSource);
      write(files.length ? { from, to, files } : { from, to });
      from = to;
    } catch {
      on = false;
    }
  };
  const timer = setInterval(take, tick);
  timer.unref();
  const stop = () => {
    if (!on) return;
    take();
    clearInterval(timer);
    if (on) write({ end: now() });
    on = false;
  };
  process.on('exit', stop);
  for (const sig of ['SIGTERM', 'SIGINT']) {
    const own = () => {
      take();
      if (process.listenerCount(sig) === 1) {
        stop();
        process.removeListener(sig, own);
        process.kill(pid, sig);
      }
    };
    process.prependListener(sig, own);
  }
  return { take, stop };
}

if (
  process.env[CODE_REACH_ENV] &&
  process.execArgv.some((a) => a === pathToFileURL(SELF).href || a.endsWith(`=${pathToFileURL(SELF).href}`))
) {
  try {
    startCodeReach(process.env[CODE_REACH_ENV]);
  } catch {
  }
}
