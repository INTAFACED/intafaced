// The second look at project-state#5207, on a throwaway machine with a real stack: CASE = swap | nothing | killed. TEST only.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { stripVTControlCharacters } from 'node:util';

const { OLD, NEW, BUILD_RUN, CASE, GH_TOKEN, RUNNER_TEMP: TEMP, GITHUB_STEP_SUMMARY: SUMMARY, UPDATER } = process.env;
const REPO = process.cwd();
const KEEP =
  /^(PATH|HOME|USER|LOGNAME|SHELL|LANG|LC_ALL|CI|CARGO_HOME|RUSTUP_HOME|PNPM_HOME|CARGO_INCREMENTAL|TURBO_TELEMETRY_DISABLED|LOCAL_STACK_NATS_BIN)$/;
const whole = { ...process.env };
for (const k of Object.keys(process.env)) if (!KEEP.test(k)) delete process.env[k];
Object.assign(process.env, { INTAFACED_SANCTIONS_REGIONS: 'KP', INTAFACED_SANCTIONS_LIST_SOURCE: 'open-beta check placeholder' });
if (whole.SABOTAGE === 'no way back') {
  const f = path.join(REPO, 'tooling/beta/beta-host.mjs');
  const code = fs.readFileSync(f, 'utf8');
  if (code.includes('  if (head !== good) {'))
    fs.writeFileSync(f, code.replace('  if (head !== good) {', '  if (moves && head === target) {'));
}
const host = await import(path.join(REPO, 'tooling/beta/beta-host.mjs'));
const paths = host.betaPaths(path.join(TEMP, 'home'));
const t0 = Date.now();
const say = (line) =>
  console.log(`EV ${new Date().toISOString().slice(11, 19)} +${String(Math.round((Date.now() - t0) / 1000)).padStart(4)}s ${line}`);
const must = (cmd, args, opt = {}) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 27, ...opt });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} ended ${r.status}: ${`${r.stdout}\n${r.stderr}`.slice(-1500)}`);
  return r.stdout.trim();
};
const json = (f, d) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return d;
  }
};
const tail = (file, n) => {
  try {
    return fs.readFileSync(file, 'utf8').split('\n').slice(-n).join('\n');
  } catch {
    return '';
  }
};
const stamp = () => json(path.join(paths.state, 'build-stamp.json'), {});

let failGoodBuild = null;
const run = (p, cmd, args, { cwd, env }) =>
  new Promise((resolve) => {
    const what = `${cmd} ${args.map((a) => path.basename(String(a))).join(' ')}`;
    if (args.includes('--beside') && failGoodBuild && must('git', ['rev-parse', 'HEAD'], { cwd: paths.checkout }) === failGoodBuild) {
      say(`FAULT: ${what} ends 1`);
      return resolve(1);
    }
    say(`runs: ${what}${env.LOCAL_STACK_BACKEND_PREBUILT ? ' (tested build)' : ''}`);
    const out = fs.openSync(p.log, 'a');
    const child = spawn(cmd, args, { cwd, env, stdio: ['ignore', out, out] });
    child.on('close', (code) => {
      fs.closeSync(out);
      say(`ended ${code}: ${what}`);
      resolve(code ?? 1);
    });
    child.on('error', () => resolve(127));
  });
// The real step on the build main's walks ran on; only its name is changed to the exam's version. A bad version's files carry a mark.
const marks = new Set((whole.MARKS ?? '').split(',').filter(Boolean));
const broken = new Set((whole.BROKEN ?? '').split(',').filter(Boolean));
const MARK = '// of the bad version';
const takeBuild = async (p, sha) => {
  const took = await host.takeTestedBuild(p, sha, {
    walksOf: () => [{ id: Number(BUILD_RUN), run_number: 1, event: 'push', conclusion: 'success' }],
    runWith: async (_p, cmd, args) => {
      const r = spawnSync(cmd, args, { cwd: p.root, env: { ...process.env, GH_TOKEN }, encoding: 'utf8' });
      if (r.status !== 0) say(`${cmd} ended ${r.status}: ${r.stderr.slice(-300)}`);
      if (cmd === 'timeout' && r.status === 0) {
        const f = path.join(args.at(-1), 'build-stamp.json');
        fs.writeFileSync(f, JSON.stringify({ ...json(f, {}), head: sha }));
      }
      if (cmd === 'tar' && r.status === 0 && marks.has(sha))
        for (const part of ['services', 'packages'])
          for (const n of fs.readdirSync(path.join(args[3], part))) {
            const f = path.join(args[3], part, n, 'dist/index.js');
            if (fs.existsSync(f))
              fs.appendFileSync(
                f,
                `\n${MARK}\n${n === 'svc-support' && broken.has(sha) ? "throw new Error('this version does not start');\n" : ''}`,
              );
          }
      return r.status ?? 1;
    },
  });
  if (marks.has(sha)) say(`the bad version's files now in the folders: ${markedFiles().length}`);
  return took;
};
const markedFiles = () =>
  ['services', 'packages'].flatMap((part) =>
    fs
      .readdirSync(path.join(paths.checkout, part))
      .map((n) => path.join(paths.checkout, part, n, 'dist/index.js'))
      .filter((f) => fs.existsSync(f) && fs.readFileSync(f, 'utf8').includes(MARK)),
  );
const io = (sha, newer = false) => ({
  run,
  takeBuild,
  proven: () => ({ sha, run: 0, why: 'the exam names it' }),
  gate: () => ({ ok: true, why: 'the exam names it' }),
  check: async () => ({ ok: true, lines: ['ok   skipped by the exam'] }),
  paidCeiling: null,
  newer: () => newer,
});
if (UPDATER) {
  const r = await host.round(paths, io(UPDATER));
  say(`updater: ends ${r.state} on ${String(r.sha).slice(0, 9)} ${r.reason ?? ''}`);
  process.exit(0);
}

const WALKS = 'J-home-ia-07.pw.mjs J-support-public-02.pw.mjs J-identity-04.pw.mjs';
const walk = (cwd, name, stop = () => false) =>
  new Promise((resolve) => {
    const env = {
      ...host.stackEnv(paths, process.env, true, null),
      JOURNEY_FILES: WALKS,
      JOURNEY_REPORT: path.join(TEMP, `walk-${name}.json`),
      CI: '1',
    };
    const child = spawn(
      'pnpm',
      [
        'exec',
        'playwright',
        'test',
        '--config',
        'apps/customer/tests/real-app/real-app.playwright.config.mjs',
        '--trace',
        'off',
        '--retries',
        '0',
      ],
      { cwd, env, detached: true },
    );
    const steps = [];
    let rest = '';
    const read = (d) => {
      rest += d;
      const lines = rest.split('\n');
      rest = lines.pop();
      for (const l of lines) {
        const m = /^\s*(✓|✘|ok|x|-)\s+\d+\s+(?:\[[^\]]+\]\s+›\s+)?(\S+?):\d+:\d+\s+›\s+(.*?)(?:\s+\(([\d.]+m?s|[\d.]+m)\))?\s*$/.exec(
          stripVTControlCharacters(l),
        );
        if (m)
          steps.push({
            at: Date.now(),
            ok: m[1] === '✓' || m[1] === 'ok' ? true : m[1] === '-' ? null : false,
            title: `${m[2]} ${m[3]}`.slice(-120),
          });
      }
      fs.appendFileSync(path.join(TEMP, `walk-${name}.log`), d);
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    const timer = setInterval(() => {
      if (stop()) {
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch {}
      }
    }, 500);
    child.on('close', () => {
      clearInterval(timer);
      const failed = steps.filter((s) => s.ok === false).map((s) => s.title.slice(0, 60));
      say(`walk ${name}: ${steps.filter((s) => s.ok).length} pass, failed: ${JSON.stringify(failed)}`);
      resolve(
        steps
          .filter((s) => s.ok)
          .map((s) => s.title)
          .sort(),
      );
    });
  });
const givePackages = (to) => {
  for (const part of ['packages', 'services'])
    for (const p of fs.readdirSync(path.join(paths.checkout, part))) {
      const dist = path.join(paths.checkout, part, p, 'dist');
      if (!fs.existsSync(dist)) continue;
      fs.rmSync(path.join(to, part, p, 'dist'), { recursive: true, force: true });
      fs.cpSync(dist, path.join(to, part, p, 'dist'), { recursive: true });
    }
};
const noteFile = path.join(TEMP, 'person.json');
const person = (mode) => {
  const env = { ...process.env, ...host.stackEnv(paths, process.env, true, null) };
  const r = spawnSync(process.execPath, [path.join(REPO, 'tooling/beta/open-beta-check/person.mjs'), mode, paths.checkout, noteFile], {
    cwd: paths.checkout,
    env,
    encoding: 'utf8',
    timeout: 120_000,
  });
  const said = r.status === 0 ? JSON.parse(r.stdout.trim().split('\n').at(-1)) : `failed: ${`${r.stderr}`.slice(-400)}`;
  say(`person ${mode}: ${JSON.stringify(said)}`);
  return said;
};
const probeFile = path.join(TEMP, 'probe.jsonl');
let probe;
const samples = () =>
  fs
    .readFileSync(probeFile, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l));
const startProbe = async () => {
  probe?.kill();
  const dist = path.join(paths.checkout, 'apps/customer/dist');
  const assets = ['assets', 'static', 'js']
    .map((d) => path.join(dist, d))
    .find((d) => fs.existsSync(d) && fs.readdirSync(d).some((f) => f.endsWith('.js')));
  probe = spawn('node', [path.join(REPO, 'tooling/beta/open-beta-check/probe.mjs'), host.BETA_LINK, paths.status, assets, probeFile], {
    stdio: 'inherit',
  });
  await sleep(4000);
};

// What is really there and really running, whatever the status says.
const truth = async (want) => {
  const dist = path.join(paths.checkout, 'apps/customer/dist');
  const files = fs.readdirSync(dist, { recursive: true }).map(String);
  const names = new Set(files.map((f) => path.basename(f)));
  const lost = new Set();
  for (const f of files.filter((x) => /\.(js|html)$/.test(x)))
    for (const m of fs.readFileSync(path.join(dist, f), 'utf8').matchAll(/["'`/]([\w.-]+-[\w-]{8}\.(?:js|css))["'`]/g))
      if (!names.has(m[1])) lost.add(m[1]);
  const procs = json(path.join(paths.state, 'run/processes.json'), {});
  const s = stamp();
  const otherBuild = Object.entries(procs)
    .filter(([, r]) => r.build && r.build !== s.backendBuild && r.build !== s.customerBuild && r.build !== s.invitationBuild)
    .map(([n]) => n);
  const status = json(paths.status, {});
  const page = await fetch(host.BETA_LINK).then(
    (r) => r.status,
    () => 0,
  );
  const signIn = await fetch(`${host.BETA_LINK}api/v1/health`).then(
    (r) => r.status,
    () => 0,
  );
  return {
    status: `${status.state} ${String(status.sha).slice(0, 9)}`,
    rightVersion: status.state === 'up' && status.sha === want,
    checkout: must('git', ['rev-parse', '--short=9', 'HEAD'], { cwd: paths.checkout }),
    stampHead: s.head?.slice(0, 9) ?? s.head,
    filesOfTheBadVersion: markedFiles().length,
    customerFilesMissing: [...lost].slice(0, 5),
    runningAnotherBuild: otherBuild,
    page,
    api: signIn,
    why: status.why,
    refused: status.refused?.reason,
  };
};
// Follows one or more rounds from outside, second by second.
const follow = async (name, work, want) => {
  const before = person('before');
  await startProbe();
  say(`== ${name}`);
  const from = Date.now();
  await work();
  const to = Date.now();
  await sleep(3000);
  const all = samples().filter((s) => s.at >= from && s.at <= to);
  const open = all.filter((s) => s.state === 'up');
  // What a tester meets: the front shows the app whenever the status says up.
  const badWhileOpen = open.filter((s) => s.page.code !== 200 || [0, 502].includes(s.prices.code)).length;
  const out = {
    took_s: Math.round((to - from) / 1000),
    open_s: open.length,
    closed_s: all.length - open.length,
    brokenWhileOpen_s: badWhileOpen,
    ...(await truth(want)),
    person: { before, after: person('after') },
  };
  say(`${name}: ${JSON.stringify(out)}`);
  result[name] = out;
  return out;
};
const version = (message, ...edits) => {
  const who = {
    GIT_AUTHOR_NAME: 'exam',
    GIT_AUTHOR_EMAIL: 'exam@example.invalid',
    GIT_COMMITTER_NAME: 'exam',
    GIT_COMMITTER_EMAIL: 'exam@example.invalid',
  };
  const index = { env: { ...process.env, GIT_INDEX_FILE: path.join(TEMP, 'exam.index'), ...who } };
  must('git', ['read-tree', NEW], index);
  for (const [file, edit] of edits) {
    const blob = must('git', ['hash-object', '-w', '--stdin'], {
      input: `${edit(must('git', ['show', `${NEW}:${file}`]))}\n`,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    must('git', ['update-index', '--cacheinfo', `100644,${blob},${file}`], index);
  }
  return must('git', ['commit-tree', must('git', ['write-tree'], index), '-p', NEW, '-m', message], index);
};
const SUPPORT = 'services/svc-support/src/index.ts';
const PAGE = 'apps/customer/src/main.tsx';
const pageFile = fs.existsSync(PAGE)
  ? PAGE
  : must('git', ['ls-files', 'apps/customer/src/main.*', 'apps/customer/src/index.ts*']).split('\n')[0];

const result = { case: CASE };
const updaterTo = (sha) => {
  say(`an updater of its own moves to ${sha.slice(0, 9)}`);
  return spawn(process.execPath, [path.join(REPO, 'tooling/beta/open-beta-check/exam.mjs')], {
    cwd: REPO,
    env: { ...whole, UPDATER: sha, MARKS: [...marks].join(','), BROKEN: [...broken].join(',') },
    stdio: 'inherit',
  });
};
const until = async (ready, ms = 600_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) if (ready()) return true;
  throw new Error('waited in vain');
};
try {
  fs.mkdirSync(path.dirname(paths.checkout), { recursive: true });
  const start = CASE === 'swap' ? OLD : NEW;
  must('git', ['worktree', 'add', '--detach', paths.checkout, start]);
  fs.mkdirSync(paths.state, { recursive: true, mode: 0o700 });
  fs.writeFileSync(paths.screening, '{}\n');
  if (fs.existsSync(path.join(TEMP, 'stack-state/cargo-target')))
    fs.renameSync(path.join(TEMP, 'stack-state/cargo-target'), path.join(paths.state, 'cargo-target'));
  if (fs.existsSync('.turbo/cache')) fs.cpSync('.turbo/cache', path.join(paths.checkout, '.turbo/cache'), { recursive: true });
  for (const c of fs.readdirSync('crates'))
    if (fs.existsSync(`crates/${c}/dist`))
      fs.cpSync(`crates/${c}/dist`, path.join(paths.checkout, 'crates', c, 'dist'), { recursive: true });
  must('pnpm', ['install', '--frozen-lockfile'], { cwd: paths.checkout });
  const first = await host.round(paths, { ...io(start), ...(CASE === 'swap' ? { takeBuild: async () => false } : {}) });
  say(`round 1 ends: ${first.state} ${first.reason ?? ''}`);
  if (first.state !== 'up') throw new Error(`the first version did not come up: ${first.reason}`);
  givePackages(REPO);

  if (CASE === 'swap') {
    await follow(
      'update',
      async () => {
        await host.round(paths, io(NEW, true));
        await sleep(2000);
        await host.round(paths, io(NEW));
      },
      NEW,
    );
    givePackages(REPO);
    result.stepsOnNew = (await walk(REPO, 'new')).length;
    const bad = version(
      'its customer app does not build',
      [pageFile, (c) => `${c}\nimport './this-file-does-not-exist';`],
      [SUPPORT, (c) => `${c}\n// a service moves too`],
    );
    marks.add(bad);
    await follow('customerDoesNotBuild', () => host.round(paths, io(bad)), NEW);
    result.stepsAfterTheWayBack = (await walk(REPO, 'back')).length;
    await follow('quietRound', () => host.round(paths, io(bad)), NEW);
  }
  if (CASE === 'nothing') {
    const before = await walk(REPO, 'before');
    const bad = version(
      'it does not build',
      [pageFile, (c) => `${c}\nimport './this-file-does-not-exist';`],
      [SUPPORT, (c) => `${c}\n// a service moves too`],
    );
    marks.add(bad);
    failGoodBuild = NEW;
    await follow('nothingBuilds', () => host.round(paths, io(bad)), NEW);
    const during = await walk(REPO, 'during');
    failGoodBuild = null;
    result.steps = { before: before.length, onTheOldOneWithReplacedFiles: during.length };
    await follow('nextRound', () => host.round(paths, io(bad)), NEW);
    result.steps.after = (await walk(REPO, 'after')).length;
  }
  if (CASE === 'killed') {
    const better = version('a good next version', [SUPPORT, (c) => `${c}\n// the next version`]);
    await follow(
      'killedInTheBuild',
      async () => {
        const u = updaterTo(better);
        const said = fs.statSync(paths.log).size;
        await until(() => fs.readFileSync(paths.log, 'utf8').slice(said).includes('build: customer app'));
        await sleep(8000);
        u.kill('SIGKILL');
        say('the updater is killed while the customer app is built; what it started goes on');
        result.killedAt = await truth(NEW);
        await sleep(Number(whole.RESTART_AFTER_MS ?? 5000));
        await host.round(paths, io(better));
        await sleep(20_000);
      },
      better,
    );
    const dies = version('it does not start', [
      SUPPORT,
      (c) => `if (process.env.PATH) throw new Error('this version does not start');\n${c}`,
    ]);
    marks.add(dies);
    broken.add(dies);
    await follow(
      'killedInTheSwitch',
      async () => {
        const u = updaterTo(dies);
        await until(() => json(paths.status, {}).state === 'updating');
        await sleep(4000);
        u.kill('SIGKILL');
        say('the updater is killed while the beta is closed');
        await sleep(60_000);
        const r = await host.round(paths, io(dies));
        say(`the next round ends ${r.state} on ${String(r.sha).slice(0, 9)} ${r.why}`);
      },
      better,
    );
  }
} catch (e) {
  result.error = String(e?.stack ?? e).slice(0, 3000);
  say(`the exam itself failed: ${result.error}`);
} finally {
  probe?.kill();
  console.log(`\n=== round.log, its last lines\n${tail(paths.log, 260)}`);
  console.log(`\nRESULT ${JSON.stringify(result, null, 2)}`);
  if (SUMMARY) fs.appendFileSync(SUMMARY, `\`\`\`json\n${JSON.stringify(result, null, 2)}\n\`\`\`\n`);
  process.exit(result.error ? 1 : 0);
}
