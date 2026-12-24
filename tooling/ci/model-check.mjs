#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { executableInGit } from '../scripts/git-mode.mjs';

export const SELF = ['tooling/ci/model-check.mjs'];
const MODEL_FILE = /^((?:services|crates)\/[^/]+)\/model\/([^/]+)\.tla$/;
const NAMED_PATH = /(?:services|packages|crates)\/[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+/g;

export function trackedFiles(root) {
  return execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\0')
    .filter(Boolean);
}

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
    if (!executableInGit(root, check)) {
      errors.push(`${check} is not executable`);
      continue;
    }
    if (!byDir.has(dir)) byDir.set(dir, { name: m[2], service: m[1], dir, check });
    else byDir.get(dir).name += `+${m[2]}`;
  }
  return { models: [...byDir.values()], errors };
}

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

/** Whether a change reaches a modelled service, read by the merge seal: then its CI run must hold a green Model check. */
const modelsAt = new Map();
export function reachesModel(changed, root) {
  if (!modelsAt.has(root)) {
    const files = trackedFiles(root);
    const { models } = findModels(root, files);
    modelsAt.set(root, { models, named: new Map(models.map((m) => [m.dir, namedPaths(root, m, files)])) });
  }
  const { models, named } = modelsAt.get(root);
  return hits(changed, models, named).length > 0;
}

const CODE_FILE = /\.(?:ts|tsx|mts|mjs|js|rs|sql|sh|tla)$/;
const ROOTED = /^(?:services|packages|crates|apps|tooling)\//;
const NAME = /^[A-Za-z_]\w*(?:(?:\.|::)[A-Za-z_]\w*)*$/;
const OTHER_FILE = /\.(?:cfg|toml|json|md|ya?ml|txt|lock)$/;

function spans(text) {
  const out = [];
  let fenced = false;
  for (const l of text.split('\n')) {
    if (/^\s*```/.test(l)) fenced = !fenced;
    else if (!fenced) for (const m of l.matchAll(/`([^`]+)`/g)) out.push(m[1]);
  }
  return out;
}

function namesOf(span) {
  let s = span;
  for (let prev = ''; prev !== s;) [prev, s] = [s, s.replace(/\([^()]*\)/g, '')];
  if (!NAME.test(s) || OTHER_FILE.test(s)) return [];
  return s.split(/\.|::/);
}

function pathOf(span, dir) {
  if (/\s/.test(span)) return null;
  const p = span.replace(/(?::\d+(?:-\d+)?|#L\d+(?:-L?\d+)?)$/, '');
  if (ROOTED.test(p)) return p.replace(/[.]+$/, '').replace(/\/$/, '');
  if (CODE_FILE.test(p)) return `${dir}/${p}`;
  return null;
}

const exists = (files, p) => files.some((f) => f === p || f.startsWith(`${p}/`));

export function gonePaths(root, models, files) {
  const errors = [];
  for (const m of models) {
    for (const { cover, text } of coverTexts(root, m, files)) {
      const seen = new Set();
      for (const p of new Set((text.match(NAMED_PATH) ?? []).map((x) => x.replace(/[.]+$/, '')))) {
        seen.add(p);
        if (!exists(files, p))
          errors.push(`${m.dir}/${cover} names ${p}, which is gone: the model no longer covers it; fix ${cover} or the model`);
      }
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
      const namesIn = (cell) => [
        ...new Set(
          spans(cell)
            .filter((s) => !pathOf(s, m.dir))
            .flatMap(namesOf),
        ),
      ];
      const head = cells(rows[0]);
      const header = named(head[1] ?? '');
      const body = [
        [`${head[0].trim()} (the header)`, head[1] ?? '', true],
        ...rows.slice(1).map((r) => [cells(r)[0].trim(), cells(r)[1] ?? '', false]),
      ];
      for (const [label, cell, isHeader] of body) {
        const all = [...new Set([...named(cell), ...(isHeader ? [] : header)])];
        const where = all.filter((p) => exists(files, p));
        const names = namesIn(cell);
        if (!names.length) continue;
        if (all.length && !where.length) continue;
        if (!where.length) {
          errors.push(`${m.dir}/${cover}: the row "${label}" names ${names.map((n) => `\`${n}\``).join(', ')} and no file to find them in`);
          continue;
        }
        const code = where.map(read).join('\n');
        for (const n of names)
          if (!new RegExp(`(?<![A-Za-z0-9_])${n}(?![A-Za-z0-9_])`).test(code))
            errors.push(
              `${m.dir}/${cover}: the row "${label}" names \`${n}\`, which ${where.join(', ')} no longer has: fix ${cover} from the code, or the model`,
            );
      }
    }
  }
  return errors;
}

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
