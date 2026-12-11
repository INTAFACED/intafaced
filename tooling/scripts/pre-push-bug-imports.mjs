/**
 * A bug fix's tests that cannot load on the code before the fix, known from git alone before the push.
 *
 * CI's Bug test on the base (tooling/ci/bug-test-base.mjs) puts every file the change touches that is not a test back to
 * main, runs each changed test file there, and passes only when one of them fails by its own expect or assert. A test
 * that imports a module or an export only the fix adds does not load there ("does not load on the code before this fix
 * (TS2307 …)"), so it shows nothing; when every changed test is like that, the job fails. Over 28 Nov to 5 Dec 2026, 45
 * builders' first pushes failed so (project-state#4355), each a CI round for what git can tell in a second.
 *
 * This reads what the job will run, the way it reads it: a changed test file (and a changed test helper it imports) at
 * the head, every other file at the base (main as CI merges onto it). It names a test whose import is missing there:
 *   - a relative module, or a workspace package's module (`@intafaced/x/sub` → its `src/sub`), that only the change adds
 *     (the compiler's TS2307);
 *   - a name imported from such a module that the base's copy does not export and the head's does (TS2305, TS2459).
 * It says nothing when it can't tell: a module from npm or a path alias, a name behind `export *` or `export =`, an export
 * form it doesn't read, a type-only import (vitest erases it). CI's job stays the judge; this only refuses what it would.
 *
 *   refusal({ ... }) → the refusal's text, or null: every test the job would run on the base fails to load there.
 */
import { isTestPath, kindOf } from '../ci/bug-test-base.mjs';

const EXTS = ['', '.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.jsx', '/index.ts', '/index.tsx', '/index.js', '/index.mjs'];

const normal = (p) => {
  const out = [];
  for (const s of p.split('/')) {
    if (s === '..') out.pop();
    else if (s && s !== '.') out.push(s);
  }
  return out.join('/');
};

const withExts = (p) => {
  const out = EXTS.map((e) => p + e);
  const js = p.match(/^(.*)\.(?:m?js|jsx)$/); // TypeScript's ESM style: `./x.js` names x.ts
  if (js) out.push(`${js[1]}.ts`, `${js[1]}.tsx`, `${js[1]}.mts`);
  return out;
};

/** The repo paths a specifier may name from `from`, or null when it is not a path this reads (npm, an alias). */
export function candidates(from, spec, packages) {
  if (spec.startsWith('.')) return withExts(normal(`${from.split('/').slice(0, -1).join('/')}/${spec}`));
  const m = spec.match(/^(@intafaced\/[^/]+)(?:\/(.+))?$/);
  if (!m || !packages.has(m[1])) return null;
  // A workspace package's `./*` export is its dist/*.js, built from src/*.ts.
  return withExts(`${packages.get(m[1])}/src/${m[2] ?? 'index'}`);
}

/** The value imports in a module's text, [{ spec, names }]; `import type` and `{ type X }` left out (vitest erases them). */
export function importsOf(text) {
  const out = [];
  const re = /(?:^|\n)\s*(?:import|export)\s+(type\s+)?([^'";]*?)\s*from\s*['"]([^'"]+)['"]|(?:^|\n)\s*import\s*['"]([^'"]+)['"]/g;
  for (let m; (m = re.exec(text));) {
    if (m[4]) {
      out.push({ spec: m[4], names: [] });
      continue;
    }
    if (m[1]) continue;
    const names = [];
    const braces = m[2].match(/\{([\s\S]*)\}/);
    if (braces)
      for (const part of braces[1].split(',')) {
        const t = part.trim();
        if (!t || /^type\s/.test(t)) continue;
        const name = t.split(/\s+as\s+/)[0].trim();
        if (/^[A-Za-z_$][\w$]*$/.test(name) && name !== 'default') names.push(name);
      }
    out.push({ spec: m[3], names });
  }
  return out;
}

/** Whether a module's text exports `name` in a form this reads: true, false, or null when it can't tell. */
export function exportsName(text, name) {
  if (/export\s*\*|export\s*=/.test(text)) return null;
  const n = name.replace(/\$/g, '\\$');
  return [
    `export\\s+(?:declare\\s+)?(?:default\\s+)?(?:async\\s+)?(?:abstract\\s+)?(?:function\\*?|const|let|var|class|enum|namespace)\\s+${n}(?![\\w$])`,
    `export\\s+(?:const|let|var)\\s*[{\\[][^}\\]]*(?:^|[^\\w$])${n}(?![\\w$])`,
    `export\\s*\\{[^}]*(?:^|[\\s,{])(?:[\\w$]+\\s+as\\s+)?${n}\\s*(?:[,}]|as\\s)`,
  ].some((re) => new RegExp(re).test(text));
}

/**
 * Why one test file cannot load on the base: [] when nothing is found. `read(rev, path)` is the file's text or null;
 * `changed` the paths the change touches. A changed test file is read at the head (the job keeps it there); anything
 * else, untouched test helpers included, is main's.
 */
export function unloadable({ test, read, base, head, changed, packages }) {
  const problems = [];
  const seen = new Set();
  const revOf = (p) => (changed.has(p) && isTestPath(p) ? head : base);
  const visit = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const text = read(revOf(file), file);
    if (text === null) return;
    for (const { spec, names } of importsOf(text)) {
      const paths = candidates(file, spec, packages);
      if (!paths) continue;
      const atHead = paths.find((p) => read(head, p) !== null);
      if (!atHead) continue; // nothing this can read at the head either (generated, aliased): CI decides
      const rev = revOf(atHead);
      const there = paths.find((p) => read(rev, p) !== null);
      if (!there) {
        problems.push(`\`${file}\` imports \`${spec}\`, a module only this fix adds (TS2307)`);
        continue;
      }
      if (rev === head) {
        visit(there);
        continue;
      }
      const baseText = read(rev, there);
      const headText = read(head, atHead);
      for (const n of names)
        if (exportsName(baseText, n) === false && exportsName(headText, n) === true)
          problems.push(`\`${file}\` imports \`${n}\` from \`${spec}\`, which only this fix exports (TS2305)`);
    }
  };
  visit(test);
  return problems;
}

/**
 * The refusal CI's Bug test on the base would give for want of a test that loads there, or null. `changedStatus` is
 * git's `--name-status` against the merge base; `packageOf(path)` the package.json (parsed) of the package holding a
 * path at the head, or null. Refuses only when the change touches a file that is not a test (else the job runs no base)
 * and every changed test the job runs (vitest or node:test, as its `kindOf` reads it) fails to load.
 */
export function refusal({ issue, changedStatus, read, base, head, packages, packageOf }) {
  const changed = new Set(changedStatus.map((c) => c.path));
  if (changedStatus.every((c) => isTestPath(c.path))) return null;
  const runs = changedStatus
    .filter((c) => c.status !== 'D')
    .map((c) => c.path)
    .filter((p) => {
      const kind = kindOf(p, read(head, p) ?? '', packageOf(p) ?? {});
      return kind === 'node' || kind === 'vitest';
    });
  if (!runs.length) return null;
  const found = [];
  for (const test of runs) {
    const problems = unloadable({ test, read, base, head, changed, packages });
    if (!problems.length) return null;
    found.push(problems[0]);
  }
  return [
    `no test this fix for #${issue} changes loads on the code before the fix, so CI's Bug test on the base fails it ("does not load on the code before this fix … it must fail by its own expect or assert, not by importing something only the fix adds"):`,
    ...found.map((f) => `  - ${f}`),
  ].join('\n');
}
