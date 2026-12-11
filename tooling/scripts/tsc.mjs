#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..', '..');
const TSC = join(REPO, 'node_modules', 'typescript', 'lib', 'tsc.js');
const TSRS = join(REPO, 'node_modules', 'tsrs', 'bin', 'tsrs');

export const checkerOf = (env = process.env) => (env.CI || !existsSync(TSRS) ? 'tsc' : 'tsrs');

const PASS_THROUGH = new Set([
  '--build',
  '-b',
  '--watch',
  '-w',
  '--incremental',
  '-i',
  '--tsBuildInfoFile',
  '--composite',
  '--init',
  '--version',
  '-v',
  '--help',
  '-h',
  '--all',
  '--showConfig',
  '--listFilesOnly',
  '--generateTrace',
]);

export function planOf(argv, cwd, checker = 'tsc') {
  if (argv.some((a) => PASS_THROUGH.has(a.split('=')[0]))) return { args: argv };
  if (argv.some((a) => !a.startsWith('-') && /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/.test(a))) return { args: argv };
  if (!argv.includes('--noEmit')) return checker === 'tsrs' ? { args: argv, checker } : { args: argv };
  const at = argv.findIndex((a) => a === '-p' || a === '--project');
  let project = at >= 0 ? argv[at + 1] : 'tsconfig.json';
  if (project === undefined) return { args: argv };
  project = isAbsolute(project) ? project : resolve(cwd, project);
  if (existsSync(project) && statSync(project).isDirectory()) project = join(project, 'tsconfig.json');
  if (!existsSync(project)) return { args: argv };
  const name = `${basename(project, extname(project))}${checker === 'tsrs' ? '.tsrs' : ''}.tsbuildinfo`;
  const buildInfo = join(dirname(project), 'node_modules', '.cache', 'tsc', name);
  const own = checker === 'tsrs' ? ['--declaration', 'false', '--declarationMap', 'false'] : [];
  return { args: [...argv, ...own, '--incremental', '--tsBuildInfoFile', buildInfo], project, buildInfo, checker };
}

const git = (cwd, ...a) => {
  const r = spawnSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return r.status === 0 ? r.stdout.trim() : null;
};

export function seedOf(project, checker = 'tsc') {
  const cwd = dirname(project);
  const top = git(cwd, 'rev-parse', '--show-toplevel');
  const common = git(cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir');
  if (!top || !common) return null;
  const key = relative(realpathSync(top), realpathSync(project)).split(/[\\/]/).join('%');
  return join(common, 'intafaced-tsc-seed', `${key}${checker === 'tsrs' ? '.tsrs' : ''}.tsbuildinfo`);
}

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};

async function lock(buildInfo, project) {
  const dir = `${buildInfo}.lock`;
  mkdirSync(dirname(dir), { recursive: true });
  let said = false;
  for (;;) {
    try {
      mkdirSync(dir);
      writeFileSync(join(dir, 'pid'), `${process.pid}\n`);
      return () => rmSync(dir, { recursive: true, force: true });
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
    let holder = NaN;
    try {
      holder = Number(readFileSync(join(dir, 'pid'), 'utf8'));
    } catch {}
    const fresh = Number.isNaN(holder) && Date.now() - statSync(dir, { throwIfNoEntry: false })?.mtimeMs < 10_000;
    if (!fresh && (Number.isNaN(holder) || !alive(holder))) {
      rmSync(dir, { recursive: true, force: true });
      continue;
    }
    if (!said) {
      console.error(
        `typecheck: waiting for the check of ${relative(process.cwd(), project) || project} already running in this worktree (pid ${holder})`,
      );
      said = true;
    }
    await sleep(200);
  }
}

function copyWhole(from, to) {
  mkdirSync(dirname(to), { recursive: true });
  const tmp = `${to}.${process.pid}.tmp`;
  copyFileSync(from, tmp);
  renameSync(tmp, to);
}

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};

export function forgetAnswers(buildInfo, info, { every = false } = {}) {
  const ids = every
    ? info.fileNames.map((_, i) => i + 1)
    : (info.semanticDiagnosticsPerFile ?? []).map((e) => (Array.isArray(e) ? e[0] : e));
  const tmp = `${buildInfo}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify({ ...info, semanticDiagnosticsPerFile: ids }));
  renameSync(tmp, buildInfo);
}

/**
 * External: Did this check take TypeScript 7.0's path that leaves dependents unchecked? When a file that declares globals is
 * itself changed (its text, or what its imports resolve to) and its declarations change, TypeScript marks "every file
 * affected" and then re-checks only the changed files; every other file keeps its stored answer, stale errors and
 * stale passes alike (typescript-go v7.0.2, internal/execute/incremental/affectedfileshandler.go, getFilesAffectedBy
 * and handleDtsMayChangeOfAffectedFile). Read from the build-info before and after the check.
 */
export function skippedDependents(before, after) {
  const sig = (fi) => (typeof fi === 'string' ? fi : fi.noSignature ? '' : fi.signature || fi.version);
  const refsOf = (b) => {
    const m = new Map();
    for (const [file, list] of b.referencedMap ?? [])
      m.set(
        b.fileNames[file - 1],
        b.fileIdsList[list - 1]
          .map((i) => b.fileNames[i - 1])
          .sort()
          .join('\n'),
      );
    return m;
  };
  const old = new Map(before.fileNames.map((n, i) => [n, before.fileInfos[i]]));
  let oldRefs, newRefs;
  return after.fileNames.some((name, i) => {
    const now = after.fileInfos[i];
    if (typeof now === 'string' || !now.affectsGlobalScope) return false;
    const was = old.get(name);
    if (was === undefined) return true;
    if (sig(was) === sig(now)) return false;
    if ((typeof was === 'string' ? was : was.version) !== now.version) return true;
    oldRefs ??= refsOf(before);
    newRefs ??= refsOf(after);
    return oldRefs.get(name) !== newRefs.get(name);
  });
}

export const threadsOf = (args, env = process.env) =>
  env.CI || args.some((a) => ['--singleThreaded', '--checkers', '--builders'].includes(a.split('=')[0]))
    ? args
    : [...args, '--singleThreaded'];

function tsc(args, cwd, { capture = false, checker = 'tsc' } = {}) {
  const child = spawn(process.execPath, checker === 'tsrs' ? [TSRS, ...args] : [TSC, ...threadsOf(args)], {
    cwd,
    stdio: capture ? ['inherit', 'pipe', 'pipe'] : 'inherit',
  });
  const out = [];
  const err = [];
  child.stdout?.on('data', (d) => out.push(d));
  child.stderr?.on('data', (d) => err.push(d));
  const forward = (sig) => child.kill(sig);
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, forward);
  return new Promise((r) => {
    child.on('error', () => r(1));
    child.on('close', (c, sig) => r(c ?? (sig ? 1 : 0)));
  }).then((code) => {
    for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.off(sig, forward);
    return capture ? { code, out: Buffer.concat(out), err: Buffer.concat(err) } : code;
  });
}

export const errorsOf = (text) => text.split('\n').filter((l) => /\berror TS\d+:/.test(l));

async function build(args, cwd) {
  const first = await tsc(args, cwd, { capture: true, checker: 'tsrs' });
  const errors = errorsOf(`${first.out}${first.err}`);
  if (first.code !== 0 && errors.length > 0 && errors.every((l) => /\berror TS2883:/.test(l))) {
    console.error(`tsc: tsrs refused ${errors.length} declaration(s) tsc 7.0 emits (TS2883); building with tsc`);
    return tsc(args, cwd);
  }
  process.stdout.write(first.out);
  process.stderr.write(first.err);
  return first.code;
}

export async function run(argv, { cwd = process.cwd() } = {}) {
  const plan = planOf(argv, cwd, checkerOf());
  if (!plan.buildInfo && plan.checker !== 'tsrs') return tsc(plan.args, cwd);
  if (!plan.buildInfo) return build(plan.args, cwd);
  const args = process.stdout.isTTY && !argv.some((a) => a.startsWith('--pretty')) ? [...plan.args, '--pretty'] : plan.args;
  const release = await lock(plan.buildInfo, plan.project);
  const seed = seedOf(plan.project, plan.checker);
  try {
    if (seed && !existsSync(plan.buildInfo) && existsSync(seed)) {
      copyWhole(seed, plan.buildInfo);
      console.error('typecheck: started from the last passing check of this project on this machine');
    }
    const before = existsSync(plan.buildInfo) ? readJson(plan.buildInfo) : null;
    if (before?.semanticDiagnosticsPerFile?.some(Array.isArray)) forgetAnswers(plan.buildInfo, before);
    let result = await tsc(args, cwd, { capture: true, checker: plan.checker });
    const after = before && readJson(plan.buildInfo);
    if (after && skippedDependents(before, after)) {
      console.error('typecheck: a file that declares globals changed, which TypeScript 7.0 does not follow; checking every file again');
      forgetAnswers(plan.buildInfo, after, { every: true });
      result = await tsc(args, cwd, { capture: true, checker: plan.checker });
    }
    process.stdout.write(result.out);
    process.stderr.write(result.err);
    const code = result.code;
    if (code === 0 && seed && existsSync(plan.buildInfo)) {
      try {
        copyWhole(plan.buildInfo, seed);
      } catch {}
    }
    return code;
  } finally {
    release();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href)
  process.exitCode = await run(process.argv.slice(2));
