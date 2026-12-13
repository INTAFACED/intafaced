#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { executeScenario } from './scenario-harness.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..', '..');

const HELP = `Usage: pnpm scenarios:prove <scenario> --base <rev> [--head <rev>] [--out <dir>] [--upload-command "<cmd>"]

Runs one real-app scenario on <base> and <head> (default HEAD) and proves the fix:
  exit 0  Proven: scenario FAILS on base (ASSERTION_FAILED) and PASSES on head
  exit 1  Not proven (passes on both, fails on both, or regresses on head)
  exit 2  App/build failed to start, bad revision, or invalid scenario
  exit 3  App started, but scenario failed before its assertion
`;

export function parseProveArgs(argv) {
  const opts = {
    scenario: null,
    base: null,
    head: 'HEAD',
    out: null,
    uploadCommand: null,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--base') opts.base = argv[++i] ?? null;
    else if (a === '--head') opts.head = argv[++i] ?? 'HEAD';
    else if (a === '--out') opts.out = argv[++i] ?? null;
    else if (a === '--upload-command') opts.uploadCommand = argv[++i] ?? null;
    else if (a.startsWith('--')) throw new Error(`Unknown option: ${a}`);
    else if (!opts.scenario) opts.scenario = a;
    else throw new Error(`Unexpected extra argument: ${a}`);
  }
  return opts;
}

const shortSha = (sha) => String(sha ?? '').slice(0, 10);

function captureLabel(filePath) {
  return (path.basename(filePath) ?? '')
    .replace(/\.png$/, '')
    .replace(/^\d+-/, '')
    .replaceAll('-', ' ');
}

export function buildProof(base, head, linkFn = (p) => p) {
  const baseTag = `\`${shortSha(base.sha)}\``;
  const headTag = `\`${shortSha(head.sha)}\``;
  const broken = base.status === 'error' ? base : head.status === 'error' ? head : undefined;
  let verdict;
  if (broken !== undefined) {
    const sideName = broken === base ? `base ${baseTag}` : `head ${headTag}`;
    const hint =
      broken.stopped === 'scenario' ? ' The app ran and the scenario stopped before its assertion: fix the scenario and run it again.' : '';
    verdict = `Not proven: the scenario could not run on ${sideName} (${broken.message ?? 'unknown error'}).${hint}`;
  } else if (base.status === 'passed') {
    verdict =
      head.status === 'passed'
        ? `Not proven: the scenario passes on base ${baseTag} too, so it does not reproduce the bug.`
        : `Not proven: the scenario passes on base ${baseTag} and fails on head ${headTag}, so head breaks it.`;
  } else if (head.status === 'passed') {
    verdict = `Proven: the scenario fails on base ${baseTag} and passes on head ${headTag}.`;
  } else {
    verdict = `Not proven: the scenario fails on base ${baseTag} and still fails on head ${headTag}.`;
  }

  const labels = [...new Set([...(base.captures ?? []), ...(head.captures ?? [])].map(captureLabel))];
  const cell = (side, result, label) => {
    const hit = (result.captures ?? []).find((p) => captureLabel(p) === label);
    return hit ? `![${side} ${shortSha(result.sha)}: ${label}](${linkFn(hit)})` : '';
  };
  const outcome = (result) => {
    if (result.status === 'passed') return '✅ passed';
    const badge = result.status === 'failed' ? '❌ failed' : '⚠️ could not run';
    const msg = (result.message ?? '').replaceAll('\n', '<br>').replaceAll('|', '\\|');
    return `${badge}<br>${msg}`;
  };
  const markdown = [
    `### Scenario: ${head.title || base.title}`,
    '',
    `**${verdict}**`,
    '',
    `|  | Base ${baseTag} | Head ${headTag} |`,
    '| --- | --- | --- |',
    `| Result | ${outcome(base)} | ${outcome(head)} |`,
    ...labels.map((label) => `| ${label} | ${cell('Base', base, label)} | ${cell('Head', head, label)} |`),
    '',
  ].join('\n');

  const failsOnBase = base.status === 'failed';
  const passesOnHead = head.status === 'passed';
  const couldNotRun = broken?.stopped ?? null;
  const exitCode = failsOnBase && passesOnHead ? 0 : couldNotRun === 'scenario' ? 3 : couldNotRun === 'app' ? 2 : 1;

  return {
    scenario: head.title || base.title,
    failsOnBase,
    passesOnHead,
    couldNotRun,
    exitCode,
    baseSha: base.sha,
    headSha: head.sha,
    verdict,
    steps: { base: base.steps ?? [], head: head.steps ?? [] },
    captures: [...(base.captures ?? []), ...(head.captures ?? [])],
    markdown,
    base,
    head,
  };
}

function runCmd(cmd, args, { cwd = REPO_ROOT, inherit = false } = {}) {
  const res = spawnSync(cmd, args, {
    cwd,
    encoding: 'utf8',
    stdio: inherit ? 'inherit' : ['ignore', 'pipe', 'pipe'],
  });
  return { status: res.status ?? 1, stdout: res.stdout ?? '', stderr: res.stderr ?? '', error: res.error };
}

function gitRev(rev, repoRoot = REPO_ROOT) {
  const r = runCmd('git', ['rev-parse', '--verify', `${rev}^{commit}`], { cwd: repoRoot });
  if (r.status !== 0) throw new Error(`Cannot resolve git revision "${rev}": ${r.stderr.trim()}`);
  return r.stdout.trim();
}

function withCommitCheckout(sha, repoRoot, fn) {
  const headSha = gitRev('HEAD', repoRoot);
  const status = runCmd('git', ['status', '--porcelain', '--untracked-files=no'], { cwd: repoRoot }).stdout.trim();
  const distExists = fs.existsSync(path.join(repoRoot, 'apps', 'customer', 'dist', 'index.html'));
  if (sha === headSha && status.length === 0) {
    if (!distExists) {
      const build = runCmd('pnpm', ['exec', 'turbo', 'run', 'build', '--filter', '@intafaced/customer'], {
        cwd: repoRoot,
        inherit: true,
      });
      if (build.status !== 0) throw new Error(`Build failed on ${shortSha(sha)}`);
    }
    return fn(repoRoot);
  }
  const worktreeDir = `${repoRoot}-scenario-${shortSha(sha)}-${process.pid}`;
  const removeWorktree = () => {
    runCmd('git', ['worktree', 'remove', '--force', worktreeDir], { cwd: repoRoot });
    runCmd('git', ['worktree', 'prune'], { cwd: repoRoot });
    fs.rmSync(worktreeDir, { recursive: true, force: true });
  };
  removeWorktree();
  const add = runCmd('git', ['worktree', 'add', '--quiet', '--detach', '--force', worktreeDir, sha], { cwd: repoRoot });
  if (add.status !== 0) {
    throw new Error(`git worktree add failed for ${shortSha(sha)}: ${add.stderr.trim()}`);
  }
  return Promise.resolve()
    .then(async () => {
      const install = runCmd('pnpm', ['install', '--frozen-lockfile', '--prefer-offline'], { cwd: worktreeDir, inherit: true });
      if (install.status !== 0) throw new Error(`pnpm install failed on ${shortSha(sha)}`);
      const build = runCmd('pnpm', ['exec', 'turbo', 'run', 'build', '--filter', '@intafaced/customer'], {
        cwd: worktreeDir,
        inherit: true,
      });
      if (build.status !== 0) throw new Error(`customer build failed on ${shortSha(sha)}`);
      return fn(worktreeDir);
    })
    .finally(() => {
      removeWorktree();
    });
}

async function loadScenarioModule(scenarioPath) {
  const mod = await import(pathToFileURL(scenarioPath).href);
  const exported = Object.values(mod).filter((v) => v && typeof v === 'object' && v.__isScenario === true);
  if (exported.length !== 1) {
    throw new Error(`Scenario file must export exactly one defineScenario(...) (found ${exported.length})`);
  }
  return exported[0];
}

function uploadCaptures(uploadCommand, captures) {
  if (!uploadCommand || captures.length === 0) return new Map();
  const [cmd, ...args] = uploadCommand.trim().split(/\s+/).filter(Boolean);
  const res = runCmd(cmd, [...args, ...captures], { cwd: REPO_ROOT });
  if (res.status !== 0) {
    process.stderr.write(`Upload command failed, linking local captures: ${res.stderr.trim()}\n`);
    return new Map();
  }
  const urls = res.stdout.trim().split('\n').filter(Boolean);
  if (urls.length !== captures.length) {
    process.stderr.write(`Upload command printed ${urls.length} lines for ${captures.length} captures; linking local captures.\n`);
    return new Map();
  }
  return new Map(captures.map((cap, idx) => [cap, urls[idx]]));
}

async function runSide(side, rev, scenario, proveDir, repoRoot) {
  let sha;
  try {
    sha = gitRev(rev, repoRoot);
  } catch (err) {
    return {
      sha: rev,
      status: 'error',
      stopped: 'app',
      title: scenario.title,
      message: err.message,
      steps: [],
      captures: [],
    };
  }
  const resultsDir = path.join(proveDir, side, 'results');
  fs.rmSync(path.join(proveDir, side), { recursive: true, force: true });
  fs.mkdirSync(resultsDir, { recursive: true });
  let result;
  try {
    const execRes = await withCommitCheckout(sha, repoRoot, (appDir) => executeScenario({ scenario, appDir, resultsDir, repoRoot }));
    result = { sha, ...execRes };
  } catch (err) {
    result = {
      sha,
      status: 'error',
      stopped: 'app',
      title: scenario.title,
      message: err?.message ?? String(err),
      steps: [],
      captures: [],
    };
  }
  fs.writeFileSync(path.join(proveDir, `${side}.json`), `${JSON.stringify(result, null, 2)}\n`, 'utf8');
  return result;
}

async function main() {
  const opts = parseProveArgs(process.argv.slice(2));
  if (opts.help || !opts.scenario || !opts.base) {
    process.stdout.write(HELP);
    process.exit(opts.help ? 0 : 2);
  }
  const scenarioPath = path.resolve(process.cwd(), opts.scenario);
  if (!fs.existsSync(scenarioPath)) {
    process.stderr.write(`Scenario file not found: ${scenarioPath}\n`);
    process.exit(2);
  }
  let scenario;
  try {
    scenario = await loadScenarioModule(scenarioPath);
  } catch (err) {
    process.stderr.write(`${err.message}\n`);
    process.exit(2);
  }
  const proveDir = opts.out ? path.resolve(opts.out) : path.join(REPO_ROOT, '.verify', 'scenarios', 'prove');
  fs.rmSync(proveDir, { recursive: true, force: true });
  fs.mkdirSync(proveDir, { recursive: true });

  const base = await runSide('base', opts.base, scenario, proveDir, REPO_ROOT);
  const head = await runSide('head', opts.head, scenario, proveDir, REPO_ROOT);
  const links = uploadCaptures(opts.uploadCommand, [...(base.captures ?? []), ...(head.captures ?? [])]);
  const proof = buildProof(base, head, (cap) => links.get(cap) ?? path.relative(proveDir, cap));

  fs.writeFileSync(path.join(proveDir, 'proof.md'), proof.markdown, 'utf8');
  fs.writeFileSync(path.join(proveDir, 'proof.json'), `${JSON.stringify(proof, null, 2)}\n`, 'utf8');
  process.stdout.write(`${JSON.stringify(proof, null, 2)}\n`);
  process.exit(proof.exitCode);
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  main().catch((err) => {
    process.stderr.write(`scenarios:prove fatal error: ${err.message}\n`);
    process.exit(2);
  });
}
