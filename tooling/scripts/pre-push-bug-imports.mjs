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
  const js = p.match(/^(.*)\.(?:m?js|jsx)$/);
  if (js) out.push(`${js[1]}.ts`, `${js[1]}.tsx`, `${js[1]}.mts`);
  return out;
};

export function candidates(from, spec, packages) {
  if (spec.startsWith('.')) return withExts(normal(`${from.split('/').slice(0, -1).join('/')}/${spec}`));
  const m = spec.match(/^(@intafaced\/[^/]+)(?:\/(.+))?$/);
  if (!m || !packages.has(m[1])) return null;
  return withExts(`${packages.get(m[1])}/src/${m[2] ?? 'index'}`);
}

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

export function exportsName(text, name) {
  if (/export\s*\*|export\s*=/.test(text)) return null;
  const n = name.replace(/\$/g, '\\$');
  return [
    `export\\s+(?:declare\\s+)?(?:default\\s+)?(?:async\\s+)?(?:abstract\\s+)?(?:function\\*?|const|let|var|class|enum|namespace)\\s+${n}(?![\\w$])`,
    `export\\s+(?:const|let|var)\\s*[{\\[][^}\\]]*(?:^|[^\\w$])${n}(?![\\w$])`,
    `export\\s*\\{[^}]*(?:^|[\\s,{])(?:[\\w$]+\\s+as\\s+)?${n}\\s*(?:[,}]|as\\s)`,
  ].some((re) => new RegExp(re).test(text));
}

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
      if (!atHead) continue;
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
