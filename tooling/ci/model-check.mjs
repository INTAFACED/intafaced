#!/usr/bin/env node
/**
 * Which TLA+ models a change is checked against (.github/workflows/model-check.yml, #8645).
 *
 * The models are found, never listed: every tracked `*.tla` file must sit in `services/<service>/model/` (or a Rust
 * service's `crates/<service>/model/`) beside an executable `check.sh`, or the plan fails naming it. A change is checked when it touches a service that has a model,
 * a file under `services/`, `packages/` or `crates/` that one of a model's COVERS files names (the OneHold model covers
 * svc-matching's book and the ledger recipes that build its fill and release keys), the workflow or this script. A checked change runs every model in the repo, not only the touched one.
 *
 *   node tooling/ci/model-check.mjs plan < changed-paths.txt   one path per line; prints the plan as JSON
 *   node tooling/ci/model-check.mjs plan --all                 every model, whatever changed
 *
 * With GITHUB_OUTPUT set, it also writes `run` (true or false) and `models` (a JSON list for the job matrix).
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SELF = ['.github/workflows/model-check.yml', 'tooling/ci/model-check.mjs'];
const MODEL_FILE = /^((?:services|crates)\/[^/]+)\/model\/([^/]+)\.tla$/;
const NAMED_PATH = /(?:services|packages|crates)\/[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+/g;

/** The repo's tracked files, relative to root. */
export function trackedFiles(root) {
  return execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\0')
    .filter(Boolean);
}

/**
 * Every model in the tracked files: { name, service, dir, check }, one per `model/` folder (a folder's several `.tla`
 * files are one model, run by its one check.sh). `errors` names each `.tla` that no check.sh would run.
 */
export function findModels(root, files = trackedFiles(root)) {
  const tracked = new Set(files);
  const byDir = new Map();
  const errors = [];
  for (const f of files.filter((p) => p.endsWith('.tla')).sort()) {
    const m = f.match(MODEL_FILE);
    if (!m) {
      errors.push(`${f} is a model outside services/<service>/model/ or crates/<service>/model/, so no run checks it`);
      continue;
    }
    const dir = `${m[1]}/model`;
    const check = `${dir}/check.sh`;
    if (!tracked.has(check)) {
      errors.push(`${f} has no ${check} to run it`);
      continue;
    }
    if (!(statSync(join(root, check)).mode & 0o111)) {
      errors.push(`${check} is not executable`);
      continue;
    }
    if (!byDir.has(dir)) byDir.set(dir, { name: m[2], service: m[1], dir, check });
    else byDir.get(dir).name += `+${m[2]}`;
  }
  return { models: [...byDir.values()], errors };
}

/** Each COVERS file of a model, `COVERS.md` and any `<name>-COVERS.md`, as { cover, text }; a missing one is skipped. */
function coverTexts(root, model, files) {
  const out = [];
  for (const cover of [
    'COVERS.md',
    ...files.filter((f) => f.startsWith(`${model.dir}/`) && f.endsWith('-COVERS.md')).map((f) => f.slice(model.dir.length + 1)),
  ]) {
    try {
      out.push({ cover, text: readFileSync(join(root, model.dir, cover), 'utf8') });
    } catch {
      continue;
    }
  }
  return out;
}

/** The paths under `services/`, `packages/` or `crates/` that a model's COVERS files name, outside the model's own service. */
export function namedPaths(root, model, files) {
  const tracked = new Set(files);
  const out = new Set();
  for (const { text } of coverTexts(root, model, files)) {
    for (const p of text.match(NAMED_PATH) ?? []) {
      const path = p.replace(/[.]+$/, '');
      if (!path.startsWith(`${model.service}/`) && tracked.has(path)) out.add(path);
    }
  }
  return [...out].sort();
}

/** Why each changed path calls for the model check; empty when none does. */
export function hits(changed, models, named) {
  const out = [];
  for (const path of changed) {
    if (SELF.includes(path)) out.push(`${path}: the check itself`);
    for (const m of models) {
      if (path.startsWith(`${m.service}/`)) out.push(`${path}: ${m.service} has the ${m.name} model`);
      if (named.get(m.dir)?.includes(path)) out.push(`${path}: ${m.dir}/COVERS.md names it`);
    }
  }
  return out;
}

/** A code file a COVERS file names by its extension; `check.sh` and the `.tla` files are its own folder's. */
const CODE_FILE = /\.(?:ts|tsx|mts|mjs|js|rs|sql|sh|tla)$/;
const ROOTED = /^(?:services|packages|crates|apps|tooling)\//;
const IDENT = /^[A-Za-z_][A-Za-z0-9_]*(?:\(\))?$/;

/** The backticked spans of Markdown, line by line, fences left out. */
const spans = (text) =>
  text
    .split('\n')
    .filter((l) => !/^\s*```/.test(l))
    .flatMap((l) => [...l.matchAll(/`([^`]+)`/g)].map((m) => m[1]));

/**
 * Where a backticked span points, or null when it is no path: a path from the repo root (under services/, packages/,
 * crates/, apps/ or tooling/), or a code file beside the COVERS file (its check.sh, its .tla). A code file named any
 * other way (`trade-service/holds.ts`, `received-holds.ts`) is still a path, resolved beside the COVERS file, so it
 * fails unless it is there: a short name is one the check could not follow, so it is not allowed to pass unread.
 */
function pathOf(span, dir) {
  if (/\s/.test(span)) return null;
  if (ROOTED.test(span)) return span.replace(/[.]+$/, '').replace(/\/$/, '');
  if (CODE_FILE.test(span)) return `${dir}/${span}`;
  return null;
}

const exists = (files, p) => files.some((f) => f === p || f.startsWith(`${p}/`));

/**
 * Each path a model's COVERS files name that no tracked file is (or is a folder of): the model would go on passing while
 * covering nothing there, so the plan fails naming it (project-state#2962). A code file named short is resolved beside
 * the COVERS file, so a name the check cannot follow fails too (project-state#4355 A3). Pure.
 */
export function gonePaths(root, models, files) {
  const errors = [];
  for (const m of models) {
    for (const { cover, text } of coverTexts(root, m, files)) {
      const seen = new Set();
      for (const span of spans(text)) {
        const p = pathOf(span, m.dir);
        if (!p || seen.has(p)) continue;
        seen.add(p);
        if (!exists(files, p))
          errors.push(
            ROOTED.test(span)
              ? `${m.dir}/${cover} names ${p}, which is gone: the model no longer covers it; fix ${cover} or the model`
              : `${m.dir}/${cover} names \`${span}\`, which is not a file beside it: write a code path from the repo root so the check can follow it`,
          );
      }
    }
  }
  return errors;
}

/**
 * Each name in a COVERS file's "What it covers" table that the code it points at no longer has: a row's backticked
 * names (`finalize`, `mark_held`, `store.claim`'s `claim`) must each appear, as a whole word, in a file that row or
 * its column's header names. A function renamed or moved away fails the plan by name, though every
 * path is still there (project-state#4355 A3: "the check can keep passing while it describes code that no longer
 * exists"). A row that names a code name and no file to find it in fails too. Pure.
 */
export function goneNames(root, models, files) {
  const errors = [];
  const cache = new Map();
  const read = (p) => {
    if (!cache.has(p)) {
      const under = files.filter((f) => f === p || f.startsWith(`${p}/`));
      cache.set(
        p,
        under
          .map((f) => {
            try {
              return readFileSync(join(root, f), 'utf8');
            } catch {
              return '';
            }
          })
          .join('\n'),
      );
    }
    return cache.get(p);
  };
  for (const m of models) {
    for (const { cover, text } of coverTexts(root, m, files)) {
      const lines = text.split('\n');
      const start = lines.findIndex((l) => /^## What it covers\s*$/.test(l));
      if (start < 0) {
        errors.push(`${m.dir}/${cover} has no "## What it covers" table: nothing ties the model to the code`);
        continue;
      }
      const rows = [];
      for (const l of lines.slice(start + 1)) {
        if (l.startsWith('## ')) break;
        if (l.startsWith('|') && !/^\|[\s|:-]+\|$/.test(l)) rows.push(l);
      }
      if (rows.length < 2) {
        errors.push(`${m.dir}/${cover} has no rows under "## What it covers"`);
        continue;
      }
      const cells = (l) => l.split('|').slice(1, -1);
      const named = (cell) =>
        spans(cell)
          .map((s) => pathOf(s, m.dir))
          .filter(Boolean);
      const header = named(cells(rows[0])[1] ?? '');
      for (const row of rows.slice(1)) {
        const cell = cells(row)[1] ?? '';
        const all = [...new Set([...named(cell), ...header])];
        const where = all.filter((p) => exists(files, p));
        const names = spans(cell)
          .filter((s) => !pathOf(s, m.dir))
          .map((s) => s.replace(/\(\)$/, ''))
          .flatMap((s) => (IDENT.test(s) ? [s] : /^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)+$/.test(s) ? [s.split('.').at(-1)] : []));
        if (!names.length) continue;
        if (all.length && !where.length) continue; // every file it names is gone: gonePaths says so
        if (!where.length) {
          errors.push(
            `${m.dir}/${cover}: the row "${cells(row)[0].trim()}" names ${names.map((n) => `\`${n}\``).join(', ')} and no file to find them in`,
          );
          continue;
        }
        const body = where.map(read).join('\n');
        for (const n of names)
          if (!new RegExp(`(?<![A-Za-z0-9_])${n}(?![A-Za-z0-9_])`).test(body))
            errors.push(
              `${m.dir}/${cover}: the row "${cells(row)[0].trim()}" names \`${n}\`, which ${where.join(', ')} no longer has: fix ${cover} from the code, or the model`,
            );
      }
    }
  }
  return errors;
}

/** The plan: { run, models, reasons, errors }. `all` runs every model whatever changed. */
export function plan(root, changed, { all = false, files } = {}) {
  const list = files ?? trackedFiles(root);
  const { models, errors: found } = findModels(root, list);
  const errors = [...found, ...gonePaths(root, models, list), ...goneNames(root, models, list)];
  const named = new Map(models.map((m) => [m.dir, namedPaths(root, m, list)]));
  const reasons = all ? ['every model was asked for'] : hits(changed, models, named);
  return { run: errors.length === 0 && reasons.length > 0 && models.length > 0, models, reasons, errors };
}

function main(argv) {
  if (argv[0] !== 'plan') {
    console.error('usage: node tooling/ci/model-check.mjs plan [--all] < changed-paths.txt');
    return 2;
  }
  const all = argv.includes('--all');
  const changed = all
    ? []
    : readFileSync(0, 'utf8')
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
  const p = plan(process.cwd(), changed, { all });
  for (const e of p.errors) console.log(`::error::${e}`);
  console.log(`${p.models.length} model(s): ${p.models.map((m) => `${m.name} (${m.dir})`).join(', ') || 'none'}`);
  if (!all) console.log(`${changed.length} changed path(s)`);
  if (p.reasons.length) for (const r of p.reasons.slice(0, 20)) console.log(`checked because ${r}`);
  else console.log('no changed path touches a modelled service: nothing to check');
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `run=${p.run}\nmodels=${JSON.stringify(p.models)}\n`);
  if (p.errors.length) return 1;
  if (!p.models.length) {
    console.log('::error::no model found: the plan would check nothing');
    return 1;
  }
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = main(process.argv.slice(2));
