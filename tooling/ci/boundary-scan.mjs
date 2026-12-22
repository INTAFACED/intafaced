#!/usr/bin/env node
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { isEntry } from '../scripts/is-entry.mjs';

const ROOT = process.cwd();
const GROUPS = ['apps', 'services', 'packages'];
const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  '.next',
  '.turbo',
  'coverage',
  'build',
  'target',
  '.git',
  'drizzle',
  'testing',
  'tests',
  'vendored',
]);
const SOURCE = /\.(?:[cm]?[jt]sx?)$/;
const TEST = /\.(?:test|spec|fixture)\.(?:[cm]?[jt]sx?)$/;
export const ALLOW_FILE = 'tooling/ci/boundary-allow.json';

export function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');
}

function* walk(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(e.name)) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (SOURCE.test(e.name) && !TEST.test(e.name)) yield p;
  }
}

export function loadSchemas(root = ROOT) {
  const f = join(root, 'tooling/infra/postgres-init/01-service-schemas.sql');
  if (!existsSync(f)) return [];
  const text = readFileSync(f, 'utf8');
  const block = text.match(/services text\[\] := ARRAY\[([\s\S]*?)\];/);
  return block ? [...block[1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]) : [];
}

export function schemaOf(serviceDir) {
  return serviceDir.replace(/^svc-/, '').replace(/-/g, '_');
}

export const KEY_EXPR_CAP = 2000;

export function keyExpression(code, from) {
  let i = from;
  while (/\s/.test(code[i] ?? '')) i += 1;
  if (code[i] === ',' || code[i] === '}') return '';
  if (code[i] !== ':' && code[i] !== '=') return null;
  if (code[i] === '=' && (code[i + 1] === '=' || code[i + 1] === '>')) return null;
  i += 1;
  const start = i;
  let depth = 0;
  const end = Math.min(code.length, start + KEY_EXPR_CAP);
  for (; i < end; i += 1) {
    const c = code[i];
    if (c === '`') {
      for (i += 1; i < end && code[i] !== '`'; i += 1) if (code[i] === '\\') i += 1;
      continue;
    }
    if (c === '"' || c === "'") {
      for (i += 1; i < end && code[i] !== c; i += 1) if (code[i] === '\\') i += 1;
      continue;
    }
    if ('([{'.includes(c)) depth += 1;
    else if (')]}'.includes(c)) {
      if (depth === 0) break;
      depth -= 1;
    } else if ((c === ',' || c === ';') && depth === 0) break;
  }
  return code.slice(start, i);
}

export function checkSource(text, ctx, schemas) {
  const code = stripComments(text);
  const out = [];
  const add = (rule, detail) => {
    if (!out.some((o) => o.rule === rule && o.detail === detail)) out.push({ rule, file: ctx.rel, detail });
  };

  for (const m of code.matchAll(/(?:from\s+|import\s*\(\s*|require\s*\(\s*)(['"])([^'"]+)\1/g)) {
    const spec = m[2];
    const hop = spec.match(/(?:^|\/)services\/(svc-[a-z0-9-]+)\//) ?? spec.match(/^(?:\.\.\/)+(svc-[a-z0-9-]+)\//);
    if (hop && hop[1] !== ctx.service) add('B-hops', `imports ${spec}`);
    if (/(?:^|\/)apps\/[a-z0-9-]+\//.test(spec) && ctx.group !== 'apps') add('B-hops', `imports ${spec}`);
  }

  if (ctx.group === 'services' || ctx.group === 'packages') {
    const own = ctx.service ? schemaOf(ctx.service) : null;
    const TABLE =
      /\b(?:FROM|JOIN)\s+"?([a-z_]+)"?\."?[a-z_]+"?(?![a-z_"(])|\b(?:INTO|UPDATE|TRUNCATE(?:\s+TABLE)?)\s+"?([a-z_]+)"?\."?[a-z_]+"?(?![a-z_"])/gi;
    for (const q of code.matchAll(TABLE)) {
      const schema = (q[1] ?? q[2]).toLowerCase();
      if (schema !== own && schemas.includes(schema)) add('B-sql', `queries ${schema}.* from ${ctx.service ?? ctx.rel}`);
    }
    for (const m of code.matchAll(/\b(?:readFileSync|readFile|existsSync|readdirSync|readdir|statSync)\s*\(([^)\n]*)/g)) {
      const arg = m[1];
      const other = [...arg.matchAll(/\bsvc-[a-z0-9-]+/g)].find((x) => x[0] !== ctx.service);
      if ((ctx.group === 'packages' && /['"`/]services['"`/]/.test(arg)) || other)
        add('B-reads', `reads ${other ? other[0] : 'services/'} from disk`);
    }
  }

  const ledgerOwner = ctx.rel.startsWith('packages/ledger-client/') || ctx.rel.startsWith('services/svc-ledger/');
  const sharedClient = /\b(?:createHttpLedgerClient|createLedgerTransport)\b/.test(code);
  if (!ledgerOwner && ctx.group !== 'apps') {
    if (/\bentries\s*:\s*\[[^\]]{0,300}?\bdirection\s*:/.test(code) || /\bdirection\s*:\s*['"`](?:debit|credit)['"`](?!\s*\|)/.test(code))
      add('M-entries', 'builds a ledger entry (direction debit/credit) inline');
  }
  if (!ledgerOwner) {
    if (/\bimplements\s+(?:[\w.]+\s*,\s*)*LedgerClient\b/.test(code))
      add('M-client', 'implements LedgerClient outside the ledger packages');
    if (/:\s*LedgerClient\s*=\s*\{|\bas\s+LedgerClient\b|\bsatisfies\s+LedgerClient\b|<LedgerClient>\s*\{/.test(code))
      add('M-client', 'builds a LedgerClient object by hand');
    if (/\)\s*:\s*LedgerClient\s*\{/.test(code) && !sharedClient) add('M-client', 'returns a LedgerClient without the shared client');
    if (/\/trpc\/post\b/.test(code) && !sharedClient) add('M-client', 'posts to the ledger path directly');
  }

  if (ctx.group === 'services' || ctx.rel.startsWith('packages/ledger-client/')) {
    const RANDOM = /\brandomUUID\s*\(|\bDate\.now\s*\(|\bMath\.random\s*\(/;
    const decls = [...code.matchAll(/\b(?:const|let|var)\s+(\w+)\s*(?::[^=\n]+)?=\s*([^;\n]*)/g)].map((d) => ({
      name: d[1],
      at: d.index,
      random: RANDOM.test(d[2]),
    }));
    const byName = new Map();
    for (const d of decls) byName.set(d.name, [...(byName.get(d.name) ?? []), d]);
    const taintedAt = (name, at) => {
      const list = byName.get(name) ?? [];
      let last;
      for (let k = list.length - 1; k >= 0; k -= 1) {
        if (list[k].at < at) {
          last = list[k];
          break;
        }
      }
      return Boolean(last && last.random && at - last.at < 4000);
    };
    for (const m of code.matchAll(/\bidempotencyKey\b/g)) {
      const expr = keyExpression(code, m.index + m[0].length);
      if (expr === null) continue;
      const names = expr === '' ? ['idempotencyKey'] : [...expr.matchAll(/(?<![.\w$])[A-Za-z_$][\w$]*/g)].map((x) => x[0]);
      if (RANDOM.test(expr) || names.some((n) => taintedAt(n, m.index)))
        add('M-key', 'idempotency key built from randomUUID/Date.now/Math.random');
    }
  }
  return out;
}

const MONEY_NAME =
  '[a-z_]*(?:balance|available)[a-z_]*|(?:[a-z_]*_)?(?:held|locked|reserved|used|refunded)(?:_[a-z_]*)?|hold_amount|margin_current';
const MONEY_NOT = /_(?:count|at|id|seq|bps|ratio|pct)$/;
const COLUMN_TYPE =
  '(?:numeric|bigint|integer|int|int4|int8|smallint|decimal|money|real|float4|float8|double\\s+precision|varchar|text)\\b';
const BALANCE_COLUMN = new RegExp(`(?:^\\s*|\\bADD\\s+COLUMN\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?)"?(${MONEY_NAME})"?\\s+${COLUMN_TYPE}`, 'i');
const SCHEMA_COLUMN = new RegExp(
  '\\b(?:numeric|bigint|integer|decimal|text|real|varchar|smallint|doublePrecision)\\(\\s*[\'"`](' + MONEY_NAME + ')[\'"`]',
  'gi',
);

export function checkMigration(text, ctx) {
  const out = [];
  for (const line of text.split('\n')) {
    const m = line.match(BALANCE_COLUMN);
    if (m && !MONEY_NOT.test(m[1].toLowerCase())) out.push({ rule: 'M-balance', file: ctx.rel, detail: `column ${m[1].toLowerCase()}` });
  }
  return out;
}

export function checkSchemaTs(text, ctx) {
  const out = [];
  for (const m of stripComments(text).matchAll(SCHEMA_COLUMN)) {
    if (!MONEY_NOT.test(m[1].toLowerCase())) out.push({ rule: 'M-balance', file: ctx.rel, detail: `column ${m[1].toLowerCase()}` });
  }
  return out;
}

export function findCycles(graph) {
  const cycles = [];
  const state = new Map();
  const stack = [];
  const visit = (n) => {
    state.set(n, 1);
    stack.push(n);
    for (const d of graph.get(n) ?? []) {
      if (!graph.has(d)) continue;
      if (state.get(d) === 1) cycles.push([...stack.slice(stack.indexOf(d)), d]);
      else if (!state.has(d)) visit(d);
    }
    stack.pop();
    state.set(n, 2);
  };
  for (const n of graph.keys()) if (!state.has(n)) visit(n);
  return cycles;
}

function workspaceCycles(root) {
  const graph = new Map();
  for (const group of GROUPS) {
    const base = join(root, group);
    if (!existsSync(base)) continue;
    for (const d of readdirSync(base)) {
      const pj = join(base, d, 'package.json');
      if (!existsSync(pj)) continue;
      const json = JSON.parse(readFileSync(pj, 'utf8'));
      const deps = ['dependencies', 'devDependencies', 'peerDependencies'].flatMap((k) => Object.keys(json[k] ?? {}));
      graph.set(
        json.name,
        deps.filter((n) => n.startsWith('@intafaced/')),
      );
    }
  }
  return findCycles(graph).map((c) => ({ rule: 'B-cycle', file: 'package.json', detail: c.join(' -> ') }));
}

const DEP_KINDS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];
const VUE_PACKAGE = /^(?:vue|vuex|nuxt)$|^@(?:vue|nuxt)\/|^vue-/;

export function vueDeps(file, json) {
  return DEP_KINDS.flatMap((k) =>
    Object.keys(json[k] ?? {})
      .filter((n) => VUE_PACKAGE.test(n))
      .map((n) => ({ rule: 'F-vue', file, detail: `${k} ${n}` })),
  );
}

function packageDeps(root) {
  const out = [];
  const rootJson = join(root, 'package.json');
  if (existsSync(rootJson)) out.push(...vueDeps('package.json', JSON.parse(readFileSync(rootJson, 'utf8'))));
  for (const group of [...GROUPS, 'tooling']) {
    const base = join(root, group);
    if (!existsSync(base)) continue;
    for (const d of readdirSync(base)) {
      const pj = join(base, d, 'package.json');
      if (!existsSync(pj)) continue;
      const json = JSON.parse(readFileSync(pj, 'utf8'));
      const file = `${group}/${d}/package.json`;
      out.push(...vueDeps(file, json));
      if (group === 'tooling') continue;
      for (const k of DEP_KINDS) {
        for (const n of Object.keys(json[k] ?? {})) {
          if (n.startsWith('@intafaced/svc-')) out.push({ rule: 'B-deps', file, detail: `${k} ${n}` });
        }
      }
    }
  }
  return out;
}

export function scan(root = ROOT) {
  const schemas = loadSchemas(root);
  const findings = [...packageDeps(root), ...workspaceCycles(root)];
  let files = 0;
  for (const group of GROUPS) {
    const base = join(root, group);
    if (!existsSync(base)) continue;
    for (const d of readdirSync(base)) {
      const dir = join(base, d);
      if (!existsSync(join(dir, 'package.json'))) continue;
      const service = group === 'services' ? d : null;
      for (const f of walk(dir)) {
        files += 1;
        const rel = f
          .slice(root.length + 1)
          .split('\\')
          .join('/');
        const text = readFileSync(f, 'utf8');
        findings.push(...checkSource(text, { rel, group, service }, schemas));
        if (group === 'services' && d !== 'svc-ledger' && rel.endsWith('/src/db/schema.ts')) findings.push(...checkSchemaTs(text, { rel }));
      }
      const drizzle = join(dir, 'drizzle');
      if (group === 'services' && d !== 'svc-ledger' && existsSync(drizzle)) {
        for (const m of readdirSync(drizzle)) {
          if (!m.endsWith('.sql') || m.endsWith('.down.sql')) continue;
          findings.push(...checkMigration(readFileSync(join(drizzle, m), 'utf8'), { rel: `${group}/${d}/drizzle/${m}` }));
        }
      }
    }
  }
  return { findings, files, schemas: schemas.length };
}

export function applyAllow(findings, allow) {
  const used = new Set();
  const open = [];
  for (const f of findings) {
    const i = allow.findIndex((a) => a.rule === f.rule && a.file === f.file && (a.detail === undefined || f.detail.includes(a.detail)));
    if (i >= 0) used.add(i);
    else open.push(f);
  }
  return { open, stale: allow.filter((_, i) => !used.has(i)) };
}

if (isEntry(import.meta.url)) {
  const { findings, files, schemas } = scan();
  if (files === 0 || schemas === 0) {
    console.error(
      `\n✖ BOUNDARY SCAN FAILED — scope is EMPTY (${files} source file(s), ${schemas} service schema(s)). A scan of nothing is not a pass.\n`,
    );
    process.exit(1);
  }
  const allow = existsSync(join(ROOT, ALLOW_FILE)) ? JSON.parse(readFileSync(join(ROOT, ALLOW_FILE), 'utf8')).allow : [];
  const { open: openFindings, stale } = applyAllow(findings, allow);
  const open = openFindings;
  for (const a of stale) {
    const msg = `stale in ${ALLOW_FILE}: [${a.rule}] ${a.file} matches nothing; delete it.`;
    console.log(process.env.GITHUB_ACTIONS ? `::warning title=Boundary scan::${msg}` : `  ! ${msg}`);
  }
  if (open.length) {
    console.error(`\n✖ BOUNDARY SCAN FAILED — ${open.length} violation(s)\n`);
    for (const f of open) console.error(`  [${f.rule}] ${f.file}\n    → ${f.detail}\n`);
    process.exit(1);
  }
  console.log(`✓ boundary-scan clean — ${files} source file(s), ${schemas} service schema(s), ${allow.length} allowed exception(s)`);
}
