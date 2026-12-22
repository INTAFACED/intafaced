// The open-beta exam (project-state#5207): on a throwaway machine, the beta's own round() brings up version OLD, a tester
// uses it, and round() then moves it to NEW, after that to a version that doesn't build, and last to one that doesn't start. TEST only.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';

const { OLD, NEW, RUNNER_TEMP: TEMP, GITHUB_STEP_SUMMARY: SUMMARY } = process.env;
const REPO = process.cwd();
const KEEP = /^(PATH|HOME|USER|LOGNAME|SHELL|LANG|LC_ALL|CI|CARGO_HOME|RUSTUP_HOME|PNPM_HOME|CARGO_INCREMENTAL|TURBO_TELEMETRY_DISABLED|LOCAL_STACK_NATS_BIN)$/;
for (const k of Object.keys(process.env)) if (!KEEP.test(k)) delete process.env[k];
// Placeholders of this exam's own: no secret of the repository is used here.
Object.assign(process.env, { INTAFACED_SANCTIONS_REGIONS: 'KP', INTAFACED_SANCTIONS_LIST_SOURCE: 'open-beta exam placeholder' });

const host = await import(path.join(REPO, 'tooling/beta/beta-host.mjs'));
const home = path.join(TEMP, 'home');
const paths = host.betaPaths(home);
const t0 = Date.now();
const say = (line) => console.log(`EV ${new Date().toISOString().slice(11, 19)} +${String(Math.round((Date.now() - t0) / 1000)).padStart(4)}s ${line}`);
const must = (cmd, args, opt = {}) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 27, ...opt });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} ended ${r.status}: ${`${r.stdout}\n${r.stderr}`.slice(-1500)}`);
  return r.stdout.trim();
};
const tail = (file, n) => { try { return fs.readFileSync(file, 'utf8').split('\n').slice(-n).join('\n'); } catch { return ''; } };
const readStatus = () => { try { return JSON.parse(fs.readFileSync(paths.status, 'utf8')); } catch { return {}; } };

// Builds give way to the app in use, as the box's build scope makes them (build-scope.mjs).
const run = (p, cmd, args, { cwd, env }) =>
  new Promise((resolve) => {
    say(`runs: ${cmd} ${args.map((a) => path.basename(String(a))).join(' ')}`);
    const heavy = cmd === 'pnpm' || args.includes('build');
    const out = fs.openSync(p.log, 'a');
    const child = spawn(heavy ? 'nice' : cmd, heavy ? ['-n', '10', cmd, ...args] : args, { cwd, env, stdio: ['ignore', out, out] });
    child.on('close', (code) => { fs.closeSync(out); say(`ended ${code}: ${cmd} ${args.map((a) => path.basename(String(a))).join(' ')}`); resolve(code ?? 1); });
    child.on('error', () => resolve(127));
  });
const io = (sha, newer = false) => ({
  run,
  proven: () => ({ sha, run: 0, why: 'the exam names it' }),
  gate: () => ({ ok: true, why: 'the exam names it' }),
  // The TEST funds check reads every process's settings; it isn't what this exam is about.
  check: async () => ({ ok: true, lines: ['ok   skipped by the exam'] }),
  paidCeiling: null,
  newer: () => newer,
});

// A tester at the keyboard: whole walks that sign people up and in, with passwords, passkeys, codes and support requests.
const WALKS = 'J-home-ia-07.pw.mjs J-support-public-02.pw.mjs J-identity-04.pw.mjs';
const walk = (cwd, name, stop = () => false) =>
  new Promise((resolve) => {
    const env = { ...host.stackEnv(paths, process.env, true, null), JOURNEY_FILES: WALKS, JOURNEY_REPORT: path.join(TEMP, `walk-${name}.json`), CI: '1' };
    const child = spawn('pnpm', ['exec', 'playwright', 'test', '--config', 'apps/customer/tests/real-app/real-app.playwright.config.mjs', '--trace', 'off'], { cwd, env, detached: true });
    const steps = [];
    let rest = '';
    const read = (d) => {
      rest += d;
      const lines = rest.split('\n');
      rest = lines.pop();
      for (const l of lines) {
        const m = /^\s*(✓|✘|ok|x|-)\s+\d+\s+(?:\[[^\]]+\]\s+›\s+)?(\S+?):\d+:\d+\s+›\s+(.*?)(?:\s+\(([\d.]+m?s|[\d.]+m)\))?\s*$/.exec(stripVTControlCharacters(l));
        if (m) steps.push({ at: Date.now(), ok: m[1] === '✓' || m[1] === 'ok' ? true : m[1] === '-' ? null : false, title: `${m[2]} ${m[3]}`.slice(0, 150), took: m[4] });
      }
      fs.appendFileSync(path.join(TEMP, `walk-${name}.log`), d);
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    const timer = setInterval(() => { if (stop()) { try { process.kill(-child.pid, 'SIGKILL'); } catch {} } }, 500);
    child.on('close', () => { clearInterval(timer); resolve(steps); });
  });

// The walks read the packages' built files, so a copy of a version gets the ones the beta built for it.
const givePackages = (to) => {
  for (const p of fs.readdirSync(path.join(paths.checkout, 'packages'))) {
    const dist = path.join(paths.checkout, 'packages', p, 'dist');
    if (fs.existsSync(dist)) fs.cpSync(dist, path.join(to, 'packages', p, 'dist'), { recursive: true });
  }
};

const result = { old: OLD.slice(0, 9), new: NEW.slice(0, 9) };
let probe;
const probeFile = path.join(TEMP, 'probe.jsonl');
// Its old files are those of the version that serves when it starts, so every update gets a new one.
const startProbe = async () => {
  probe?.kill();
  const dist = path.join(paths.checkout, 'apps/customer/dist');
  const assets = ['assets', 'static', 'js'].map((d) => path.join(dist, d)).find((d) => fs.existsSync(d) && fs.readdirSync(d).some((f) => f.endsWith('.js')));
  probe = spawn('node', [path.join(REPO, 'tooling/beta/open-beta-exam/probe.mjs'), host.BETA_LINK, paths.status, assets, probeFile], { stdio: 'inherit' });
  await new Promise((ok) => setTimeout(ok, 5000));
};
const samples = () => fs.readFileSync(probeFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
try {
  // 1. The version that serves.
  fs.mkdirSync(path.dirname(paths.checkout), { recursive: true });
  must('git', ['worktree', 'add', '--detach', paths.checkout, OLD]);
  const walks = path.join(TEMP, 'walks');
  must('git', ['worktree', 'add', '--detach', walks, OLD]);
  fs.mkdirSync(paths.state, { recursive: true, mode: 0o700 });
  fs.writeFileSync(paths.screening, '{}\n');
  if (fs.existsSync(path.join(TEMP, 'stack-state/cargo-target'))) fs.renameSync(path.join(TEMP, 'stack-state/cargo-target'), path.join(paths.state, 'cargo-target'));
  if (fs.existsSync('.turbo/cache')) fs.cpSync('.turbo/cache', path.join(paths.checkout, '.turbo/cache'), { recursive: true });
  for (const c of fs.readdirSync('crates')) if (fs.existsSync(`crates/${c}/dist`)) fs.cpSync(`crates/${c}/dist`, path.join(paths.checkout, 'crates', c, 'dist'), { recursive: true });
  say('installs both copies of the old version');
  must('pnpm', ['install', '--frozen-lockfile'], { cwd: paths.checkout });
  must('pnpm', ['install', '--frozen-lockfile'], { cwd: walks });
  must('pnpm', ['exec', 'playwright', 'install', 'chromium'], { cwd: walks });
  const first = await host.round(paths, io(OLD));
  say(`round 1 ends: ${first.state} ${first.reason ?? ''}`);
  if (first.state !== 'up') throw new Error(`the old version did not come up: ${first.reason}`);
  givePackages(walks);

  // 2. What the tester can do while nothing else happens.
  const before = await walk(walks, 'before');
  const passing = (steps) => new Set(steps.filter((s) => s.ok).map((s) => s.title));
  say(`before the update: ${passing(before).size} of ${before.length} steps pass`);

  const update = async (name, target, { handover = false, copy = walks, can = passing(before) } = {}) => {
    await startProbe();
    const from = Date.now();
    let closed = null;
    const watch = setInterval(() => { if (!closed && readStatus().state !== 'up') { closed = Date.now(); say('the beta closes'); } }, 250);
    say(`${name}: the update starts`);
    const using = (async () => {
      const all = [];
      for (let i = 1; !closed && i < 9; i++) all.push(...(await walk(copy, `${name}-${i}`, () => Boolean(closed))));
      return all;
    })();
    let r = handover ? await host.round(paths, io(target, true)) : null;
    if (handover) { say(`hands over to the new copy: ${JSON.stringify(r)}`); await new Promise((ok) => setTimeout(ok, 3000)); }
    r = await host.round(paths, io(target));
    const to = Date.now();
    clearInterval(watch);
    say(`${name}: ends ${r.state} on ${String(r.sha).slice(0, 9)} ${r.reason ?? ''} ${r.why ?? ''}`);
    const steps = (await using).filter((s) => !closed || s.at < closed);
    const open = samples().filter((s) => s.at >= from && s.at < (closed ?? to) - 1000);
    const count = (k) => open.filter((s) => s[k].code !== 200).length;
    const ms = open.map((s) => s.page.ms).sort((a, b) => a - b);
    const known = steps.filter((s) => can.has(s.title));
    await new Promise((ok) => setTimeout(ok, 3000));
    const last = samples().at(-1);
    return {
      answersAtTheEnd: { page: last.page.code, prices: last.prices.code },
      ends: `${r.state} on ${String(r.sha).slice(0, 9)}`, reason: r.reason ?? null, refused: r.refused ?? null,
      openWhileBuilding_s: Math.round(((closed ?? to) - from) / 1000),
      closed_s: closed ? Math.round((to - closed) / 1000) : 0,
      looks: open.length, pageFailed: count('page'), pricesFailed: count('prices'), oldFileFailed: count('file'),
      oldFileFirstFail_s_before_close: closed ? (() => { const f = open.find((s) => s.file.code !== 200); return f ? Math.round((closed - f.at) / 1000) : null; })() : null,
      page_ms: { middle: ms[ms.length >> 1], p95: ms[Math.floor(ms.length * 0.95)], longest: ms.at(-1) },
      testerSteps: { passed: known.filter((s) => s.ok).length, failed: known.filter((s) => s.ok === false).map((s) => `${new Date(s.at).toISOString().slice(11, 19)} ${s.title}`) },
    };
  };

  // 3. The next version, with the hand-over a change of beta-host.mjs makes.
  result.update = await update('update', NEW, { handover: true });
  say(JSON.stringify(result.update));
  givePackages(REPO);
  const after = await walk(REPO, 'after');
  result.after = { passed: after.filter((s) => s.ok).length, of: after.length, failed: after.filter((s) => s.ok === false).map((s) => s.title) };
  say(`on the new version: ${JSON.stringify(result.after)}`);

  // 4. Two bad versions: one that doesn't build, and one that builds and dies at its start.
  const file = 'services/svc-support/src/index.ts';
  const version = (message, edit) => {
    const index = { env: { ...process.env, GIT_INDEX_FILE: path.join(TEMP, 'exam.index'), GIT_AUTHOR_NAME: 'exam', GIT_AUTHOR_EMAIL: 'exam@example.invalid', GIT_COMMITTER_NAME: 'exam', GIT_COMMITTER_EMAIL: 'exam@example.invalid' } };
    must('git', ['read-tree', NEW], index);
    const blob = must('git', ['hash-object', '-w', '--stdin'], { input: `${edit(must('git', ['show', `${NEW}:${file}`]))}\n`, stdio: ['pipe', 'pipe', 'pipe'] });
    must('git', ['update-index', '--cacheinfo', `100644,${blob},${file}`], index);
    return must('git', ['commit-tree', must('git', ['write-tree'], index), '-p', NEW, '-m', message], index);
  };
  const cases = {
    doesNotBuild: version('a version that does not build', (code) => `${code}\nconst broken: = ;`),
    doesNotStart: version('a version that does not start', (code) => `if (process.env.PATH) throw new Error('this version does not start');\n${code}`),
  };
  for (const [name, sha] of Object.entries(cases)) {
    result[name] = await update(name, sha, { copy: REPO, can: passing(after) });
    result[name].works = (await walk(REPO, `${name}-back`)).filter((s) => s.ok).length;
    say(JSON.stringify(result[name]));
  }
} catch (e) {
  result.error = String(e?.stack ?? e).slice(0, 3000);
  say(`the exam itself failed: ${result.error}`);
} finally {
  probe?.kill();
  console.log(`\n=== round.log, its last lines\n${tail(paths.log, 220)}`);
  for (const f of fs.existsSync(TEMP) ? fs.readdirSync(TEMP).filter((n) => /^walk-.*\.log$/.test(n)) : []) console.log(`\n=== ${f}\n${tail(path.join(TEMP, f), 60)}`);
  console.log(`\nRESULT ${JSON.stringify(result, null, 2)}`);
  if (SUMMARY) fs.appendFileSync(SUMMARY, `\`\`\`json\n${JSON.stringify(result, null, 2)}\n\`\`\`\n`);
  spawnSync('node', ['tooling/scripts/local-test-stack.mjs', 'stop'], { cwd: paths.checkout, env: host.stackEnv(paths, process.env, true, null), timeout: 120_000 });
  process.exit(result.error ? 1 : 0);
}
