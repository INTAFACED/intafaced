#!/usr/bin/env node
/**
 * INTAFACED Speed Ruler — GitHub runner orchestrator.
 * Lives only on branch `neon/speed-ruler`. Never merged into main.
 *
 * Reads `tooling/speed-ruler/targets.json`:
 *   - If oldRef === newRef: builds once, starts slot 0, runs `turns` baseline turns.
 *   - If oldRef !== newRef:
 *       * Customer-only diff: builds old & new apps/customer/dist, starts slot 0 once,
 *         alternates `customer-dist` between old and new in turns (15 each).
 *       * Full-stack diff: creates worktrees for old & new, builds both (`--no-admin`),
 *         starts slot 0 (old) and slot 1 (new), alternates turns (old, new, old, new, ... x15).
 *
 * Outputs `results.json` and `summary.md` (with p50 and max tables) to `--out-dir`
 * and appends `summary.md` to `$GITHUB_STEP_SUMMARY` if set.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stackPids } from '../scripts/local-test-facts.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');
const TARGETS_PATH = path.join(HERE, 'targets.json');
const MEASURE_SCRIPT = path.join(HERE, 'measure.mjs');
const RUNNER_TEMP = process.env.RUNNER_TEMP ?? '/tmp/speed-ruler';
const OUT_DIR = process.env.SPEED_RULER_OUT ?? path.join(RUNNER_TEMP, 'speed-ruler-out');

function run(cmd, args, opts = {}) {
  console.log(`$ ${cmd} ${args.join(' ')}`);
  return execFileSync(cmd, args, { stdio: 'inherit', cwd: REPO, ...opts });
}

function capture(cmd, args, opts = {}) {
  return execFileSync(cmd, args, { encoding: 'utf8', cwd: REPO, ...opts }).trim();
}

function resolveRef(ref) {
  try {
    return capture('git', ['rev-parse', '--verify', `${ref}^{commit}`]);
  } catch {
    run('git', ['fetch', 'origin', ref]);
    return capture('git', ['rev-parse', '--verify', 'FETCH_HEAD^{commit}']);
  }
}

function cpuTicksOfPids(pids) {
  let total = 0;
  for (const pid of pids) {
    try {
      const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
      const after = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
      total += Number(after[11] || 0) + Number(after[12] || 0);
    } catch {}
  }
  return total;
}

function setupWorktree(dir, sha) {
  fs.rmSync(dir, { recursive: true, force: true });
  run('git', ['worktree', 'add', '--detach', dir, sha]);
  // Reuse main's .turbo/cache and prebuilt crates/*/dist so builds take seconds instead of recompiling Rust
  const turboSrc = path.join(REPO, '.turbo', 'cache');
  if (fs.existsSync(turboSrc)) {
    fs.mkdirSync(path.join(dir, '.turbo'), { recursive: true });
    fs.cpSync(turboSrc, path.join(dir, '.turbo', 'cache'), { recursive: true });
  }
  const cratesDir = path.join(REPO, 'crates');
  if (fs.existsSync(cratesDir)) {
    for (const name of fs.readdirSync(cratesDir)) {
      const distSrc = path.join(cratesDir, name, 'dist');
      const crateDst = path.join(dir, 'crates', name);
      if (fs.existsSync(distSrc) && fs.existsSync(crateDst)) {
        fs.cpSync(distSrc, path.join(crateDst, 'dist'), { recursive: true });
      }
    }
  }
  try {
    run('pnpm', ['install', '--frozen-lockfile', '--offline'], { cwd: dir });
  } catch {
    run('pnpm', ['install', '--frozen-lockfile'], { cwd: dir });
  }
}

function startStack(cwd, slot, stateDir) {
  const env = {
    ...process.env,
    LOCAL_STACK_SLOT: String(slot),
    LOCAL_STACK_STATE: stateDir,
    LOCAL_STACK_CUSTODY_LAYER: 'off',
    LOCAL_STACK_TEST_MARKETS: 'off',
    LOCAL_STACK_USER_VENUE: 'on',
  };
  run('node', ['tooling/scripts/local-test-stack.mjs', 'start', '--no-admin'], { cwd, env });
  run('node', ['tooling/scripts/local-test-gates.mjs', 'apply'], { cwd, env });
  run('node', ['tooling/scripts/local-test-gates.mjs', 'verify'], { cwd, env });
  run('node', ['tooling/scripts/local-test-seed.mjs', 'apply', '--state', stateDir], {
    cwd,
    env: { ...env, LOCAL_TEST: '1' },
  });
}

function stopStack(cwd, slot, stateDir) {
  const env = { ...process.env, LOCAL_STACK_SLOT: String(slot), LOCAL_STACK_STATE: stateDir };
  try {
    run('node', ['tooling/scripts/local-test-stack.mjs', 'stop'], { cwd, env });
  } catch {}
}

function stats(values) {
  const nums = values.filter((v) => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b);
  if (!nums.length) return { p50: null, max: null, min: null, n: 0 };
  const mid = Math.floor(nums.length / 2);
  const p50 = nums.length % 2 === 1 ? nums[mid] : Math.round(((nums[mid - 1] + nums[mid]) / 2) * 100) / 100;
  return { p50, max: nums[nums.length - 1], min: nums[0], n: nums.length };
}

function fmt(val, unit = '') {
  if (val === null || val === undefined) return '—';
  if (unit === 'KB') return `${(val / 1024).toFixed(1)} KB`;
  if (unit === 'ms') return `${Math.round(val)} ms`;
  return `${Math.round(val * 100) / 100}${unit}`;
}

function pctDiff(oldVal, newVal) {
  if (!oldVal || oldVal === 0 || newVal === null || newVal === undefined) return '—';
  const pct = ((newVal - oldVal) / oldVal) * 100;
  const ratio = newVal > 0 ? oldVal / newVal : Infinity;
  const sign = pct > 0 ? '+' : '';
  return `${sign}${pct.toFixed(1)}% (${ratio === Infinity ? '∞' : ratio.toFixed(2)}x)`;
}

const METRIC_SPECS = [
  ['Goal 3: Cold Home transfer bytes', (r) => r.coldHome?.encodedBytes, 'KB'],
  ['Goal 3: Cold Home decoded bytes', (r) => r.coldHome?.decodedBytes, 'KB'],
  ['Goal 3: Cold Home requests', (r) => r.coldHome?.requests, ''],
  ['Goal 3: Cold Home ready', (r) => r.coldHome?.readyMs, 'ms'],
  ['Goal 3: Cold Desk transfer bytes', (r) => r.coldDesk?.encodedBytes, 'KB'],
  ['Goal 3: Cold Desk decoded bytes', (r) => r.coldDesk?.decodedBytes, 'KB'],
  ['Goal 3: Cold Desk requests', (r) => r.coldDesk?.requests, ''],
  ['Goal 3: First true price', (r) => r.coldDesk?.firstTruePriceMs, 'ms'],
  ['Goal 3: Cold Desk ready', (r) => r.coldDesk?.readyMs, 'ms'],
  ['Goal 1: Rest main-thread Task CPU (12s)', (r) => r.rest?.taskCpuMs, 'ms'],
  ['Goal 1: Rest Script CPU (12s)', (r) => r.rest?.scriptCpuMs, 'ms'],
  ['Goal 1: Rest Style CPU (12s)', (r) => r.rest?.styleCpuMs, 'ms'],
  ['Goal 1: Rest Layout CPU (12s)', (r) => r.rest?.layoutCpuMs, 'ms'],
  ['Goal 1: Rest Style recalculations (12s)', (r) => r.rest?.recalcStyleCount, ''],
  ['Goal 1: Rest Layouts (12s)', (r) => r.rest?.layoutCount, ''],
  ['Goal 1: Rest React commits (12s)', (r) => r.rest?.reactCommits, ''],
  ['Goal 1: Rest React fiber renders (12s)', (r) => r.rest?.reactRenders, ''],
  ['Goal 1: Rest WS frames (12s)', (r) => r.rest?.wsFrames, ''],
  ['Goal 1: Rest WS bytes (12s)', (r) => r.rest?.wsBytes, 'KB'],
  ['Goal 1: Rest HTTP requests (12s)', (r) => r.rest?.httpRequests, ''],
  ['Goal 1: Rest HTTP bytes (12s)', (r) => r.rest?.httpBytes, 'KB'],
  ['Goal 1: Rest PG transactions (12s)', (r) => (r.rest?.pg ? r.rest.pg.xact_commit + r.rest.pg.xact_rollback : null), ''],
  ['Goal 2: Open desk (SPA)', (r) => r.actions?.openDeskSpa?.ms, 'ms'],
  ['Goal 2: Switch market', (r) => r.actions?.switchMarket?.ms, 'ms'],
  ['Goal 2: Type a size', (r) => r.actions?.typeSize?.ms, 'ms'],
  ['Goal 2: Open review', (r) => r.actions?.openReview?.ms, 'ms'],
  ['Goal 2: Send order', (r) => r.actions?.sendOrder?.ms, 'ms'],
  ['Goal 2: Cancel order', (r) => r.actions?.cancelOrder?.ms, 'ms'],
  ['Goal 2: Close position', (r) => r.actions?.closePosition?.ms, 'ms'],
  ['Goal 2: Cmd/Ctrl+K open', (r) => r.actions?.cmdKOpen?.ms, 'ms'],
  ['Goal 2: Cmd/Ctrl+K search', (r) => r.actions?.cmdKSearch?.ms, 'ms'],
  ['Goal 2: Open wallet', (r) => r.actions?.openWallet?.ms, 'ms'],
  ['Goal 2: Open desk history', (r) => r.actions?.openDeskHistory?.ms, 'ms'],
  ['Goal 2: Open activity history', (r) => r.actions?.openHistory?.ms, 'ms'],
];

async function main() {
  const cfg = JSON.parse(fs.readFileSync(TARGETS_PATH, 'utf8'));
  const oldSha = resolveRef(cfg.oldRef);
  const newSha = resolveRef(cfg.newRef);
  const same = oldSha === newSha;
  const turns = Number(cfg.turns ?? 15);
  const restSeconds = Number(cfg.restSeconds ?? 12);
  const tickHz = Number(cfg.tickHz ?? 6);
  const label = cfg.label ?? `${oldSha.slice(0, 8)}-vs-${newSha.slice(0, 8)}`;

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const turnsDir = path.join(OUT_DIR, 'turns');
  fs.mkdirSync(turnsDir, { recursive: true });

  const changedFiles = same ? [] : capture('git', ['diff', '--name-only', oldSha, newSha]).split('\n').filter(Boolean);
  const customerOnly =
    !same &&
    changedFiles.length > 0 &&
    changedFiles.every((f) => f.startsWith('apps/customer/') && !f.startsWith('apps/customer/deployment/'));

  console.log(
    `[speed-ruler] label=${label} old=${oldSha.slice(0, 9)} new=${newSha.slice(0, 9)} same=${same} customerOnly=${customerOnly} turns=${turns}`,
  );

  const oldTurns = [];
  const newTurns = [];
  const cleanups = [];

  try {
    if (same) {
      const wt = path.join(RUNNER_TEMP, 'wt-old');
      const stateDir = path.join(RUNNER_TEMP, 'state-0');
      setupWorktree(wt, oldSha);
      cleanups.push(() => stopStack(wt, 0, stateDir));
      run('node', ['tooling/scripts/local-test-stack.mjs', 'build', '--no-admin'], {
        cwd: wt,
        env: { ...process.env, LOCAL_STACK_SLOT: '0', LOCAL_STACK_STATE: stateDir },
      });
      startStack(wt, 0, stateDir);
      const setupJson = path.join(OUT_DIR, 'setup-old.json');
      run('node', [MEASURE_SCRIPT, '--setup-only', '--slot', '0', '--state-dir', stateDir, '--repo-dir', wt, '--setup-json', setupJson]);
      for (let t = 1; t <= turns; t += 1) {
        const out = path.join(turnsDir, `old-${String(t).padStart(2, '0')}.json`);
        run('node', [
          MEASURE_SCRIPT,
          '--slot',
          '0',
          '--state-dir',
          stateDir,
          '--setup-json',
          setupJson,
          '--out',
          out,
          '--label',
          `old-${oldSha.slice(0, 8)}`,
          '--turn',
          String(t),
          '--rest-seconds',
          String(restSeconds),
          '--tick-hz',
          String(tickHz),
        ]);
        oldTurns.push(JSON.parse(fs.readFileSync(out, 'utf8')));
      }
    } else if (customerOnly) {
      const wtOld = path.join(RUNNER_TEMP, 'wt-old');
      const wtNew = path.join(RUNNER_TEMP, 'wt-new');
      const stateDir = path.join(RUNNER_TEMP, 'state-0');
      setupWorktree(wtOld, oldSha);
      setupWorktree(wtNew, newSha);
      cleanups.push(() => stopStack(wtOld, 0, stateDir));

      // Build full stack on old, plus customer build on new
      run('node', ['tooling/scripts/local-test-stack.mjs', 'build', '--no-admin'], {
        cwd: wtOld,
        env: { ...process.env, LOCAL_STACK_SLOT: '0', LOCAL_STACK_STATE: stateDir },
      });
      run('pnpm', ['--filter', '@intafaced/customer...', 'build'], {
        cwd: wtNew,
        env: { ...process.env, INTAFACED_LOCAL_STACK_BUILD: '1', VITE_LOCAL_TEST: '1' },
      });
      startStack(wtOld, 0, stateDir);
      const oldDist = path.join(wtOld, 'apps/customer/dist');
      const newDist = path.join(wtNew, 'apps/customer/dist');
      const setupJson = path.join(OUT_DIR, 'setup-shared.json');
      run('node', [MEASURE_SCRIPT, '--setup-only', '--slot', '0', '--state-dir', stateDir, '--repo-dir', wtOld, '--setup-json', setupJson]);

      for (let t = 1; t <= turns; t += 1) {
        // Alternate order each round? Keep strictly old then new in turns as requested ("old and new version in turns, 15 times each")
        for (const [tag, dist, bag] of [
          ['old', oldDist, oldTurns],
          ['new', newDist, newTurns],
        ]) {
          run('node', ['tooling/scripts/local-test-stack.mjs', 'customer-dist', dist], {
            cwd: wtOld,
            env: { ...process.env, LOCAL_STACK_SLOT: '0', LOCAL_STACK_STATE: stateDir },
          });
          const out = path.join(turnsDir, `${tag}-${String(t).padStart(2, '0')}.json`);
          run('node', [
            MEASURE_SCRIPT,
            '--slot',
            '0',
            '--state-dir',
            stateDir,
            '--setup-json',
            setupJson,
            '--out',
            out,
            '--label',
            `${tag}-${(tag === 'old' ? oldSha : newSha).slice(0, 8)}`,
            '--turn',
            String(t),
            '--rest-seconds',
            String(restSeconds),
            '--tick-hz',
            String(tickHz),
          ]);
          bag.push(JSON.parse(fs.readFileSync(out, 'utf8')));
        }
      }
    } else {
      const wtOld = path.join(RUNNER_TEMP, 'wt-old');
      const wtNew = path.join(RUNNER_TEMP, 'wt-new');
      const state0 = path.join(RUNNER_TEMP, 'state-0');
      const state1 = path.join(RUNNER_TEMP, 'state-1');
      setupWorktree(wtOld, oldSha);
      setupWorktree(wtNew, newSha);
      cleanups.push(() => stopStack(wtOld, 0, state0));
      cleanups.push(() => stopStack(wtNew, 1, state1));

      run('node', ['tooling/scripts/local-test-stack.mjs', 'build', '--no-admin'], {
        cwd: wtOld,
        env: { ...process.env, LOCAL_STACK_SLOT: '0', LOCAL_STACK_STATE: state0 },
      });
      run('node', ['tooling/scripts/local-test-stack.mjs', 'build', '--no-admin'], {
        cwd: wtNew,
        env: { ...process.env, LOCAL_STACK_SLOT: '1', LOCAL_STACK_STATE: state1 },
      });
      startStack(wtOld, 0, state0);
      startStack(wtNew, 1, state1);

      const setup0 = path.join(OUT_DIR, 'setup-old.json');
      const setup1 = path.join(OUT_DIR, 'setup-new.json');
      run('node', [MEASURE_SCRIPT, '--setup-only', '--slot', '0', '--state-dir', state0, '--repo-dir', wtOld, '--setup-json', setup0], {
        env: { ...process.env, LOCAL_STACK_SLOT: '0', LOCAL_STACK_STATE: state0 },
      });
      run('node', [MEASURE_SCRIPT, '--setup-only', '--slot', '1', '--state-dir', state1, '--repo-dir', wtNew, '--setup-json', setup1], {
        env: { ...process.env, LOCAL_STACK_SLOT: '1', LOCAL_STACK_STATE: state1 },
      });

      for (let t = 1; t <= turns; t += 1) {
        for (const [tag, slot, stateDir, otherState, setupJson, bag] of [
          ['old', '0', state0, state1, setup0, oldTurns],
          ['new', '1', state1, state0, setup1, newTurns],
        ]) {
          const inactiveBefore = cpuTicksOfPids(stackPids(otherState));
          const out = path.join(turnsDir, `${tag}-${String(t).padStart(2, '0')}.json`);
          run(
            'node',
            [
              MEASURE_SCRIPT,
              '--slot',
              slot,
              '--state-dir',
              stateDir,
              '--setup-json',
              setupJson,
              '--out',
              out,
              '--label',
              `${tag}-${(tag === 'old' ? oldSha : newSha).slice(0, 8)}`,
              '--turn',
              String(t),
              '--rest-seconds',
              String(restSeconds),
              '--tick-hz',
              String(tickHz),
            ],
            { env: { ...process.env, LOCAL_STACK_SLOT: slot, LOCAL_STACK_STATE: stateDir } },
          );
          const inactiveAfter = cpuTicksOfPids(stackPids(otherState));
          const rec = JSON.parse(fs.readFileSync(out, 'utf8'));
          rec.inactiveSlotCpuTicks = inactiveAfter - inactiveBefore;
          bag.push(rec);
        }
      }
    }
  } finally {
    for (const fn of cleanups) fn();
  }

  // Build summary table
  const lines = [
    `# Speed Ruler: \`${label}\``,
    '',
    `- **Old:** \`${oldSha.slice(0, 10)}\` (${oldTurns.length} turns)`,
    ...(same
      ? []
      : [
          `- **New:** \`${newSha.slice(0, 10)}\` (${newTurns.length} turns, mode: ${customerOnly ? 'customer-dist swap on slot 0' : 'dual-slot interleaved'})`,
        ]),
    `- **Desk at rest:** ${restSeconds}s @ ${tickHz}Hz live ticks`,
    '',
  ];

  if (same) {
    lines.push('| Metric | p50 (middle) | max (slowest) | min |');
    lines.push('| --- | ---: | ---: | ---: |');
    for (const [name, fn, unit] of METRIC_SPECS) {
      const s = stats(oldTurns.map(fn));
      lines.push(`| ${name} | ${fmt(s.p50, unit)} | ${fmt(s.max, unit)} | ${fmt(s.min, unit)} |`);
    }
  } else {
    lines.push('| Metric | Old p50 | Old max | New p50 | New max | p50 change |');
    lines.push('| --- | ---: | ---: | ---: | ---: | ---: |');
    for (const [name, fn, unit] of METRIC_SPECS) {
      const o = stats(oldTurns.map(fn));
      const n = stats(newTurns.map(fn));
      lines.push(
        `| ${name} | ${fmt(o.p50, unit)} | ${fmt(o.max, unit)} | ${fmt(n.p50, unit)} | ${fmt(n.max, unit)} | ${pctDiff(o.p50, n.p50)} |`,
      );
    }
  }

  // Include top breakdown from last turn
  const sample = (same ? oldTurns : newTurns).at(-1);
  if (sample) {
    lines.push('', '## Diagnostic Breakdown (last turn)', '');
    lines.push('### Cold Desk by category', '```json', JSON.stringify(sample.coldDesk?.byCat, null, 2), '```');
    lines.push('### Cold Desk top assets', '```json', JSON.stringify(sample.coldDesk?.top, null, 2), '```');
    lines.push('### Desk at rest top React components', '```json', JSON.stringify(sample.rest?.topComponents, null, 2), '```');
    lines.push('### Desk at rest HTTP endpoints', '```json', JSON.stringify(sample.rest?.httpByPath, null, 2), '```');
    lines.push('### Desk at rest WS frame types', '```json', JSON.stringify(sample.rest?.wsByType, null, 2), '```');
  }

  const summary = lines.join('\n') + '\n';
  fs.writeFileSync(path.join(OUT_DIR, 'summary.md'), summary);
  fs.writeFileSync(path.join(OUT_DIR, 'results.json'), JSON.stringify({ cfg, oldSha, newSha, oldTurns, newTurns }, null, 2));
  console.log(summary);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
}

await main();
