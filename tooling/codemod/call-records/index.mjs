#!/usr/bin/env node
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { parseSync } from 'oxc-parser';
import {
  applyEdits,
  bindingOf,
  forget,
  keyOf,
  leadingDoc,
  load,
  resolveRelative,
  statementEnd,
  statementStart,
  text,
  walk,
} from './ast.mjs';
import { answerFromCallers } from './answer.mjs';
import { brandAssetIds, unbranded } from './asset-id.mjs';
import { chainOf, procedures } from './router.mjs';
import { asWritten, closureOf, contractsExports, declaresSame, usedOutside } from './closure.mjs';
import { accessText, doorOf } from './door.mjs';
import { founderPartsFor } from './founder-guard.mjs';
import { partsFor } from './guard-check.mjs';
import { fanBranch, fanIn } from './fan.mjs';
import { wrapperBranch, wrapperIn } from './wrapper.mjs';
import { findSites } from './sites.mjs';
import { droppedFields, recordOutput, softlyParsed } from './narrow.mjs';
import { BUSINESS_FORMS, businessCall } from './pay-business.mjs';
import { checkedTool, toolCall, toolChecked, toolFormsIn, toolInput, toolItem, toolSchema, toolShape } from './tool-forms.mjs';

const REPO = resolve(new URL('../../..', import.meta.url).pathname);
const CONTRACTS = join(REPO, 'packages/contracts/src');
const MARK_WORDS = 'Written by tooling/codemod/call-records from the router; edit freely, the codemod only appends.';
const MARK = `/** ${MARK_WORDS} */`;

export const recordName = (mod, path) =>
  [mod, ...path.split('.').filter((seg, i) => !(i === 0 && seg === mod && path.includes('.')))]
    .map((s) =>
      s
        .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
        .replace(/-/g, '_')
        .toUpperCase(),
    )
    .join('_');
const kebab = (s) => s.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();

function args(argv) {
  const out = { paths: [], write: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--write') out.write = true;
    else if (a === '--module') out.module = argv[++i];
    else if (a === '--service') out.service = argv[++i];
    else if (a === '--paths') out.paths = argv[++i].split(',').filter(Boolean);
    else if (a === '--file') out.file = argv[++i];
    else if (a === '--router-fn') out.routerFn = argv[++i];
    else if (a === '--json') out.json = argv[++i];
    else if (a === '--skip-file') out.skip = JSON.parse(readFileSync(argv[++i], 'utf8'));
    else if (a === '--keep-file') out.keep = JSON.parse(readFileSync(argv[++i], 'utf8'));
    else if (a === '--door') out.door = argv[++i];
    else if (a === '--from-rev') out.fromRev = argv[++i];
    else if (a === '--callers-only') out.callersOnly = true;
    else throw new Error(`unknown argument ${a}`);
  }
  if (!out.module) throw new Error('--module is required');
  if (Boolean(out.door) !== Boolean(out.fromRev)) throw new Error('--door and --from-rev go together');
  if (out.callersOnly && out.door) throw new Error('--callers-only is for a port in flight, --door for one switched: not both');
  out.service ??= `svc-${out.module}`;
  return out;
}

function refusalReaders(serviceDir) {
  const out = [];
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', 'src'], {
    cwd: serviceDir,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  })
    .split('\n')
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
  for (const f of files) {
    const src = readFileSync(join(serviceDir, f), 'utf8');
    for (const m of src.matchAll(/^(export )?const (\w+): RefusalOf\b/gm))
      out.push({ name: m[2], file: join(serviceDir, f), exported: Boolean(m[1]) });
    for (const m of src.matchAll(/^ *const (\w+): ServiceParts\b/gm)) out.push({ name: m[1], file: join(serviceDir, f), parts: true });
  }
  return out;
}
function readerFor(readers, file, guard = undefined) {
  if (guard?.founder) return founderPartsFor(file, guard, readerFor(readers, file));
  if (/\bcheck: '/.test(guard?.text ?? '')) return partsFor(readers, file, guard, () => readerFor(readers, file));
  return (
    readers.find((r) => !r.parts && r.file === file) ??
    readers
      .filter((r) => r.exported)
      .sort((a, b) => Number(!/errors|refusal/.test(a.file)) - Number(!/errors|refusal/.test(b.file)) || a.file.length - b.file.length)[0]
  );
}

const relImport = (fromFile, toFile) => {
  let r = relative(join(fromFile, '..'), toFile).replace(/\.tsx?$/, '.js');
  if (!r.startsWith('.')) r = `./${r}`;
  return r;
};
const contractsSpec = (file) => `@intafaced/contracts/${basename(file).replace(/\.ts$/, '')}`;

export class Changes {
  constructor() {
    this.files = new Map();
  }
  of(file) {
    if (!this.files.has(file)) this.files.set(file, { edits: [], imports: new Map(), exports: new Set() });
    return this.files.get(file);
  }
  edit(file, start, end, text) {
    this.of(file).edits.push({ start, end, text });
  }
  imp(file, spec, name) {
    const f = this.of(file);
    if (!f.imports.has(spec)) f.imports.set(spec, new Set());
    f.imports.get(spec).add(name);
  }
}

function plan(opts) {
  const serviceDir = join(REPO, 'services', opts.service);
  const { procedures: procs, unread } = procedures(serviceDir, opts.routerFn);
  const all = findSites(REPO);
  const wanted = (s) =>
    s.module === opts.module &&
    (opts.paths.length === 0 || opts.paths.some((p) => s.path === p || (p.endsWith('.') && s.path?.startsWith(p))));
  const sites = all.filter(wanted);
  const hand = [];
  const byPath = new Map();
  for (const s of sites) {
    if (s.problem) {
      hand.push({ site: s, why: s.problem });
      continue;
    }
    if (s.shape === 'founderEdgeCall' && s.node.arguments[6] && softlyParsed(load(s.file), s.node)) {
      hand.push({ site: s, why: 'a sign-in call whose answer is read with .safeParse(): founderEdgeRecordRead takes no browser' });
      continue;
    }
    const arg = schemaArgOf(s);
    const checked = arg ?? (toolShape(s) ? toolChecked(s) : undefined);
    const checks = s.schema ? answerChecks(s.schema.p, s.schema.node) : checked ? answerChecks(load(s.file), checked) : [];
    if (checks.length && checkedCall(s, arg, checks)) s.checked = text(load(s.file), arg);
    else if (opts.keep?.[s.path] && checkedCall(s, arg, checks)) s.checked = text(load(s.file), arg);
    else if (checks.length && checked && checkedToolCall(s, checks)) s.checked = text(load(s.file), checked);
    else if (checks.length) {
      hand.push({
        site: s,
        why: `its own schema checks the answer, ${checks.join(', ')}: move the check to the call's \`accept\` by hand`,
      });
      continue;
    }
    if (!byPath.has(s.path)) byPath.set(s.path, []);
    byPath.get(s.path).push(s);
  }
  const readers = opts.door ? [] : refusalReaders(serviceDir);
  const door = opts.door ? doorOf(join(REPO, opts.door), opts.module) : undefined;
  const exportsIndex = contractsExports(REPO);
  const records = [];
  const existing = [];
  for (const [path, list] of byPath) {
    if (opts.skip?.[path]) {
      const skipped = opts.skip[path];
      const why = typeof skipped === 'object' ? skipped.why : `its record can't be exported as the router writes it: ${skipped}`;
      for (const s of list) hand.push({ site: s, why });
      continue;
    }
    const proc = procs.get(path);
    if (!proc) {
      const own = unread.find((u) => u.path === path);
      for (const s of list)
        hand.push({
          site: s,
          why: own
            ? `${opts.service} ${path}: ${own.why}`
            : `${opts.service} has no procedure ${path} the codemod can read${unread.length ? ` (${unread.length} router parts unread)` : ''}`,
        });
      continue;
    }
    if (proc.mounted) {
      const recArg = proc.node.arguments[0];
      const b = recArg?.type === 'Identifier' ? bindingOf(proc.p, recArg, recArg.name) : undefined;
      const name = b?.kind === 'import' ? b.imported : recArg?.name;
      const file = name ? exportsIndex.get(name) : undefined;
      if (!file) for (const s of list) hand.push({ site: s, why: `${path} is mounted from a record the codemod can't find` });
      else
        existing.push({
          path,
          name,
          file,
          sites: keepNarrowing(list, recordOutput(file, name), hand),
          kind: proc.node.callee?.property?.name,
        });
      continue;
    }
    const chain = chainOf(proc);
    if (!chain.output) {
      const taken = answerFromCallers(REPO, list, { schemaOf: schemaArgOf, checksOf: answerChecks, itemOf: listItemOf });
      const at = chain.problems.findIndex((x) => x.startsWith('no .output()'));
      if (taken.output) {
        chain.problems.splice(at, 1);
        chain.output = taken.output.node;
        chain.outputP = taken.output.p;
        chain.outputPage = Boolean(taken.output.page);
      } else chain.problems[at] = `no .output(), and the callers' own can't stand for it: ${taken.why}`;
    }
    let reader = door ? undefined : readerFor(readers, proc.p.file, chain.guard);
    if (door) {
      const row = door.calls.get(path);
      chain.problems = chain.problems.filter((x) => !/^guard |^scopedProcedure /.test(x));
      if (!row) chain.problems.push(`${opts.door} serves no call ${path}`);
      else if (row.kind !== chain.kind) chain.problems.push(`${opts.door} serves ${path} as a ${row.kind}, the router as a ${chain.kind}`);
      else if (!row.access) chain.problems.push(`${opts.door} serves ${path} to ${row.why}`);
      else {
        chain.guard = { text: accessText(row.access) };
        try {
          reader = { refusals: door.refusals(path) };
        } catch (e) {
          chain.problems.push(e.message);
        }
      }
    }
    const kindMismatch = list.filter((s) => s.kind && s.kind !== chain.kind);
    if (chain.problems.length || !reader) {
      const why =
        chain.problems.join('; ') ||
        (/\bcheck: '/.test(chain.guard?.text ?? '')
          ? `${path} names its service's own check, but its router's file declares no \`: ServiceParts\` and the check is not exported to mount it with`
          : `${opts.service} has no refusal reader this file can import (no exported \`: RefusalOf\`)`);
      for (const s of list) hand.push({ site: s, why });
      continue;
    }
    const name = recordName(opts.module, path);
    if (exportsIndex.has(name) && door && recordOfPath(exportsIndex.get(name), name, path)) {
      existing.push({
        path,
        name,
        file: exportsIndex.get(name),
        sites: keepNarrowing(list, recordOutput(exportsIndex.get(name), name), hand),
        kind: chain.kind,
      });
      continue;
    }
    if (exportsIndex.has(name)) {
      for (const s of list) hand.push({ site: s, why: `contracts already exports ${name}` });
      continue;
    }
    const badInput = chain.input ? [] : list.filter((s) => !kindMismatch.includes(s) && !noInput(s));
    for (const s of badInput) hand.push({ site: s, why: `${path} takes no input, but the caller sends one` });
    const answer = chain.outputPage ? undefined : [chain.outputP ?? proc.p, chain.output];
    const kept = keepNarrowing(
      list.filter((s) => !kindMismatch.includes(s) && !badInput.includes(s)),
      answer,
      hand,
    );
    records.push({ path, name, proc, chain, reader, sites: kept });
    for (const s of kindMismatch) hand.push({ site: s, why: `calls ${path} as a ${s.kind}, but the service mounts a ${chain.kind}` });
  }
  return { serviceDir, procs, unread, sites, records, existing, hand };
}

export function keepNarrowing(list, answer, hand) {
  if (!answer) return list;
  return list.filter((s) => {
    if (s.checked) return true;
    const arg = schemaArgOf(s);
    if (!arg) return true;
    const dropped = droppedFields(load(s.file), arg, answer[0], answer[1]);
    if (!dropped.length) return true;
    if (checkedCall(s, arg, [])) {
      s.checked = text(load(s.file), arg);
      return true;
    }
    hand.push({ site: s, why: `its own schema drops ${dropped.join(', ')} from the answer, which its record would hand back` });
    return false;
  });
}

function recordKind(file, name) {
  const src = readFileSync(file, 'utf8');
  const at = src.indexOf(`export const ${name} = defineProcedure(`);
  return at < 0 ? undefined : /kind: '(query|mutation)'/.exec(src.slice(at, src.indexOf('\n});', at)))?.[1];
}

function recordOfPath(file, name, path) {
  const src = readFileSync(file, 'utf8');
  const at = src.indexOf(`export const ${name} = defineProcedure(`);
  if (at < 0) return false;
  const end = src.indexOf('\n});', at);
  return src.slice(at, end).includes(`path: '${path}',`);
}

const INPUT_AT = { founderCall: 4, founderEdgeCall: 4, payCall: 3, useBankRead: 1, payQuery: 1, payMutate: 1 };
const inputArg = (s) =>
  s.fan?.input ??
  (s.shape === 'desk-read'
    ? s.inputProp?.value
    : s.shape === 'ops-entry'
      ? s.dispatchers[0].arguments[4]
      : s.shape === 'write-spec'
        ? undefined
        : toolShape(s)
          ? toolInput(s)
          : s.node.arguments[INPUT_AT[s.shape] ?? 2]);
function noInput(s) {
  if (s.shape === 'wrapper') return true;
  const a = inputArg(s);
  return !a || (a.type === 'Identifier' && a.name === 'undefined') || (a.type === 'ObjectExpression' && a.properties.length === 0);
}

function recordFile(opts, path, depth = 1) {
  if (opts.file && depth === 1) return join(CONTRACTS, `${opts.file.replace(/\.ts$/, '')}.ts`);
  const segs = path.split('.');
  const seg =
    depth > 1 && segs.length <= depth ? `${kebab(segs[0])}-${depth - segs.length + 2}` : segs.slice(0, depth).map(kebab).join('-');
  const primary = join(CONTRACTS, `${opts.module}-${seg}-procedures.ts`);
  if (!existsSync(primary) || readFileSync(primary, 'utf8').includes(MARK_WORDS)) return primary;
  return join(CONTRACTS, `${opts.module}-${seg}-records.ts`);
}

const fileOf = (opts, r) => recordFile(opts, r.path, r.fileDepth ?? 1);
const MAX_FILE_DEPTH = 3;
const deeper = (r) => (r.fileDepth ?? 1) < MAX_FILE_DEPTH;

function bindingsOf(src) {
  const out = new Map();
  const { program } = parseSync('bindings.ts', src);
  for (const stmt of program.body) {
    if (stmt.type === 'ImportDeclaration') {
      for (const sp of stmt.specifiers ?? [])
        out.set(sp.local.name, { from: stmt.source.value, imported: sp.imported?.name ?? sp.imported?.value ?? 'default' });
      continue;
    }
    const decl = stmt.type === 'ExportNamedDeclaration' && stmt.declaration ? stmt.declaration : stmt;
    if (decl.type === 'VariableDeclaration') {
      for (const d of decl.declarations) if (d.id.type === 'Identifier') out.set(d.id.name, { decl: true });
    } else if (decl.id?.name) out.set(decl.id.name, { decl: true });
  }
  return out;
}

function takenIn(file, src, decls, imports) {
  if (src === undefined) return undefined;
  const have = bindingsOf(src);
  const self = `./${basename(file).replace(/\.ts$/, '.js')}`;
  for (const name of decls) if (have.has(name)) return name;
  for (const { local, spec, imported } of imports) {
    if (spec === self) continue;
    const b = have.get(local);
    if (b && !(b.from === spec && b.imported === imported)) return local;
  }
  return undefined;
}

function importsOf(src) {
  const out = new Set();
  for (const m of (src ?? '').matchAll(/^import\b[^;]*?from '\.\/([\w-]+)\.js';/gms)) out.add(join(CONTRACTS, `${m[1]}.ts`));
  return out;
}

function reaches(from, to, textOf, added = []) {
  const seen = new Set();
  const next = [from];
  while (next.length) {
    const f = next.pop();
    if (f === to) return true;
    if (seen.has(f)) continue;
    seen.add(f);
    next.push(...importsOf(textOf(f)), ...added.filter(([a]) => a === f).map(([, b]) => b));
  }
  return false;
}

function build(opts, planned) {
  const routerKept = Boolean(opts.callersOnly || opts.door);
  const changes = new Changes();
  const created = new Map();
  const groups = new Map();
  for (const r of planned.records) {
    const file = fileOf(opts, r);
    if (!groups.has(file)) groups.set(file, []);
    groups.get(file).push(r);
  }
  const problems = [];
  const done = [];
  const movedTo = new Map();
  const schemaNames = new Map();
  for (const [file, recs] of groups) {
    const roots = recs.flatMap((r) => [
      { p: r.proc.p, node: r.chain.input, where: `${r.path} input` },
      { p: r.chain.outputP ?? r.proc.p, node: r.chain.output, where: `${r.path} output` },
    ]);
    const closure = closureOf(REPO, roots);
    if (closure.problems.length) {
      const good = [];
      for (const r of recs) {
        const c = closureOf(
          REPO,
          roots.filter((x) => x.where.startsWith(`${r.path} `)),
        );
        if (c.problems.length) for (const s of r.sites) planned.hand.push({ site: s, why: c.problems.join('; ') });
        else good.push(r);
      }
      if (good.length === 0) continue;
      if (good.length < recs.length) {
        groups.set(file, good);
        return build(opts, { ...planned, records: planned.records.filter((r) => good.includes(r) || fileOf(opts, r) !== file) });
      }
    }
    const keyOfMoved = (m) =>
      !m.q
        ? `inline#${m.name}`
        : routerKept && serviceFiles([m.q.file]).length
          ? `as written#${m.name}#${asWritten(m.text)}`
          : `${m.q.file}#${m.name}`;
    const clashing = (moved, seen = new Map()) =>
      moved.find((m) => {
        if (seen.has(m.name) && seen.get(m.name) !== keyOfMoved(m)) return true;
        seen.set(m.name, keyOfMoved(m));
        return false;
      });
    if (clashing(closure.moved)) {
      const keep = [];
      const moved = [];
      const seen = new Map();
      for (const r of recs) {
        const c = closureOf(
          REPO,
          roots.filter((x) => x.where.startsWith(`${r.path} `)),
        );
        const trial = new Map(seen);
        const bad = clashing(c.moved, trial);
        if (bad && keep.length) {
          if (deeper(r)) {
            moved.push(r);
            continue;
          }
          for (const site of r.sites)
            planned.hand.push({ site, why: `helper ${bad.name} clashes with another ${bad.name} in this record file and its sub-area's` });
          continue;
        }
        keep.push(r);
        for (const [k, v] of trial) seen.set(k, v);
      }
      groups.set(file, keep);
      return build(opts, {
        ...planned,
        records: planned.records
          .filter((r) => keep.includes(r) || moved.includes(r) || fileOf(opts, r) !== file)
          .map((r) => {
            if (moved.includes(r)) r.fileDepth = (r.fileDepth ?? 1) + 1;
            return r;
          }),
      });
    }
    const shared = join(CONTRACTS, `${opts.module}-call-schemas.ts`);
    if (!schemaNames.has(shared))
      schemaNames.set(
        shared,
        new Map(
          existsSync(shared)
            ? [...readFileSync(shared, 'utf8').matchAll(/^export (?:const|function|type) (\w+)/gm)].map((m) => [m[1], 'existing'])
            : [],
        ),
      );
    const taken = schemaNames.get(shared);
    const keyOf = keyOfMoved;
    if (routerKept)
      for (const m of closure.moved) {
        const k = keyOf(m);
        if (!m.q || movedTo.has(k) || taken.get(m.name) !== 'existing' || !declaresSame(shared, m.name, m.text)) continue;
        movedTo.set(k, shared);
        taken.set(m.name, k);
      }
    const reused = [];
    for (const m of closure.moved) {
      const k = keyOf(m);
      if (!m.q || movedTo.has(k) || !declaresSame(file, m.name, m.text)) continue;
      movedTo.set(k, file);
      reused.push(m);
    }
    const fresh = [...new Map(closure.moved.filter((m) => !movedTo.has(keyOf(m))).map((m) => [keyOf(m), m])).values()];
    const clash =
      fresh.some((m) => taken.has(m.name) && taken.get(m.name) !== keyOf(m)) ||
      closure.moved.some(
        (m) => !fresh.includes(m) && movedTo.get(keyOf(m)) !== shared && taken.has(m.name) && taken.get(m.name) !== keyOf(m),
      );
    const textOf = (f) => created.get(f) ?? (existsSync(f) ? readFileSync(f, 'utf8') : undefined);
    const specOf = (f) => `./${basename(f).replace(/\.ts$/, '.js')}`;
    const fromContracts = [...closure.fromContracts].map(([local, c]) => ({ local, spec: specOf(c.file), imported: c.imported }));
    const fromHomes = (target) =>
      closure.moved
        .map((m) => movedTo.get(keyOf(m)) ?? target)
        .flatMap((home, i) =>
          home === file ? [] : [{ local: closure.moved[i].name, spec: specOf(home), imported: closure.moved[i].name }],
        );
    const names = fresh.map((m) => m.name);
    const sharedTaken = clash
      ? (fresh.find((m) => taken.has(m.name) && taken.get(m.name) !== keyOf(m))?.name ?? 'a helper')
      : (takenIn(shared, textOf(shared), names, fromContracts) ??
        takenIn(file, textOf(file), [], [...fromContracts, ...fromHomes(shared)]));
    const fileTaken = sharedTaken && takenIn(file, textOf(file), names, [...fromContracts, ...fromHomes(file)]);
    if (fileTaken) {
      for (const m of reused) movedTo.delete(keyOf(m));
      const needs = recs.filter((r) => {
        const c = closureOf(
          REPO,
          roots.filter((x) => x.where.startsWith(`${r.path} `)),
        );
        return c.moved.some((m) => m.name === fileTaken) || c.fromContracts.has(fileTaken);
      });
      const offenders = needs.length ? needs : recs;
      const stay = offenders.filter((r) => !deeper(r));
      for (const r of stay)
        for (const site of r.sites)
          planned.hand.push({ site, why: `helper ${fileTaken} clashes with another ${fileTaken} in this record file and its sub-area's` });
      return build(opts, {
        ...planned,
        records: planned.records
          .filter((r) => !stay.includes(r))
          .map((r) => {
            if (offenders.includes(r) && !stay.includes(r)) r.fileDepth = (r.fileDepth ?? 1) + 1;
            return r;
          }),
      });
    }
    const edgesFor = (target) => {
      const homeOf = (m) => (fresh.includes(m) ? target : (movedTo.get(keyOf(m)) ?? target));
      return [
        ...[...closure.fromContracts.values()].map((c) => [file, c.file]),
        ...closure.moved.map((m) => [file, homeOf(m)]),
        ...(target === shared && fresh.length
          ? [
              ...[...closure.fromContracts.values()].map((c) => [shared, c.file]),
              ...closure.moved.filter((m) => !fresh.includes(m)).map((m) => [shared, homeOf(m)]),
            ]
          : []),
      ].filter(([a, b]) => a !== b && !importsOf(textOf(a)).has(b));
    };
    const cycleIn = (edges) => edges.find(([a, b]) => reaches(b, a, textOf, edges));
    let target = sharedTaken ? file : shared;
    let cycle = cycleIn(edgesFor(target));
    if (cycle && target === shared && !takenIn(file, textOf(file), names, [...fromContracts, ...fromHomes(file)])) {
      const beside = cycleIn(edgesFor(file));
      if (!beside) [target, cycle] = [file, undefined];
    }
    if (cycle) {
      const [a, b] = cycle.map((f) => basename(f));
      for (const r of recs)
        for (const site of r.sites)
          planned.hand.push({ site, why: `its record would import ${b} into ${a}, which ${b} already imports: an import cycle` });
      return build(opts, { ...planned, records: planned.records.filter((r) => !recs.includes(r)) });
    }
    for (const m of fresh) {
      movedTo.set(keyOf(m), target);
      if (target === shared) taken.set(m.name, keyOf(m));
    }
    const placed = closure.moved.map((m) => ({
      name: m.binding?.kind === 'type' ? `type ${m.name}` : m.name,
      file: movedTo.get(keyOf(m)),
    }));
    created.set(file, writeRecords(opts, file, recs, { ...closure, moved: target === file ? fresh : [] }, placed, created.get(file)));
    if (target === shared && fresh.length) {
      const fromRecords = new Map();
      for (const m of closure.moved) {
        const home = movedTo.get(keyOf(m));
        if (home && home !== shared && !fresh.includes(m)) fromRecords.set(m.binding?.kind === 'type' ? `type ${m.name}` : m.name, home);
      }
      created.set(shared, writeSchemas(opts, shared, { ...closure, moved: fresh, fromRecords }, created.get(shared)));
    }
    for (const m of [...fresh, ...reused]) {
      if (m.inline || !m.q) continue;
      if (routerKept && serviceFiles([m.q.file]).length) continue;
      const b = m.binding;
      const stmt = b.statement;
      if (b.kind === 'var' && b.declaration.declarations.length > 1) {
        problems.push(`${relative(REPO, m.q.file)}#${m.name}: shares its statement with other declarations; split it by hand first`);
        continue;
      }
      changes.edit(m.q.file, statementStart(m.q, stmt), statementEnd(m.q, stmt), '');
      changes.imp(m.q.file, contractsSpec(movedTo.get(keyOf(m))), b.kind === 'type' ? `type ${m.name}` : m.name);
      if (b.exported && importersOf(m.q.file, m.name).length > 0)
        changes.of(m.q.file).exports.add(b.kind === 'type' ? `type ${m.name}` : m.name);
    }
    for (const r of recs) {
      const { p, node } = r.proc;
      const { reader } = r;
      if (opts.door || opts.callersOnly) {
        for (const s of r.sites) rewriteSite(changes, s, r.name, contractsSpec(file), !r.chain.input);
        done.push(r);
        continue;
      }
      changes.edit(p.file, node.start, node.end, `mountRecord(${r.name}, ${text(p, r.chain.handler)}, ${reader.name})`);
      changes.imp(p.file, contractsSpec(file), r.name);
      changes.imp(p.file, '@intafaced/contracts/procedure-mount', 'mountRecord');
      for (const i of reader.imports ?? [{ file: reader.file, name: reader.name }])
        if (i.file !== p.file) changes.imp(p.file, relImport(p.file, i.file), i.name);
      for (const s of r.sites) rewriteSite(changes, s, r.name, contractsSpec(file), !r.chain.input);
      done.push(r);
    }
  }
  for (const e of planned.existing) for (const s of e.sites) rewriteSite(changes, s, e.name, contractsSpec(e.file));
  tables(changes, planned, done);
  fanIn(changes, planned, done, callText);
  const kinds = new Map(planned.existing.map((e) => [e.name, recordKind(e.file, e.name)]));
  wrapperIn(changes, planned, done, (name) => kinds.get(name));
  toolFormsIn(changes);
  return { changes, created, problems, done };
}

function tables(changes, planned, done) {
  for (const [file, f] of changes.files) {
    for (const [table, { site, moved }] of f.tables ?? []) {
      const entries = table.properties.filter(
        (pr) => pr.type === 'Property' && pr.value.type === 'ObjectExpression' && pr.value.properties.some((x) => keyOf(x) === 'procedure'),
      );
      const takesNone = moved.filter((m) => m.takesNone).length;
      const why =
        moved.length < entries.length
          ? `${site.tableName} has an entry that stays, and one call sends them all`
          : takesNone && takesNone < moved.length
            ? `${site.tableName} mixes calls that take no input with calls that do`
            : undefined;
      if (why) {
        f.edits = f.edits.filter((e) => !moved.some((m) => m.edit === e));
        const back = new Set(moved.map((m) => m.s));
        for (const r of [...done, ...planned.existing]) r.sites = r.sites.filter((s) => !back.has(s));
        for (const s of back) planned.hand.push({ site: s, why });
        continue;
      }
      const p = load(file);
      for (const d of site.dispatchers) {
        const a = d.arguments;
        const input = takesNone ? 'undefined' : text(p, a[4]);
        const rest = [text(p, a[0]), `${text(p, a[2].object)}.record`, input, text(p, a[5]), ...(a[6] ? [text(p, a[6])] : [])];
        changes.edit(file, d.start, d.end, `founderRecordRead(${rest.join(', ')})`);
      }
      changes.imp(file, site.founderCallFrom, 'founderRecordRead');
      planned.hand = planned.hand.filter((h) => !site.dispatchers.some((d) => d.start === h.site.node.start && h.site.file === file));
    }
  }
}

export const listItemOf = (s) => (toolShape(s) ? toolItem(s) : undefined);
const outputText = (r, schema) => (r.chain.outputPage ? pageOf(schema) : schema);
export const pageOf = (item) => `z.object({ items: z.array(${item}), nextCursor: z.string().nullable() })`;

export function schemaArgOf(s) {
  if (s.shape === 'desk-read' || s.shape === 'ops-entry' || s.shape === 'write-spec' || s.shape === 'wrapper') return undefined;
  const a = s.node.arguments;
  if (s.shape === 'founderCall') return s.reader ? undefined : a[5]?.arguments?.[0];
  if (s.shape === 'payCall') return s.reader ? undefined : a[4]?.arguments?.[0];
  if (BUSINESS_FORMS[s.shape]) return a[2];
  if (toolShape(s)) return toolSchema(s);
  if (s.shape === 'useBankRead' || s.shape === 'founderEdgeCall') return undefined;
  return a[3];
}

const RECORD_FORMS = {
  founderEdgeCall: (s, a) => ({
    fn: softlyParsed(load(s.file), s.node) ? 'founderEdgeRecordRead' : 'founderEdgeRecordCall',
    head: [a[0]],
    tail: a.slice(5),
  }),
  payCall: (s, a) => (s.reader ? { fn: 'payRecordRead', head: [a[0]], tail: [a[4]] } : { fn: 'payRecordCall', head: [a[0]], tail: [] }),
  useBankRead: (s, a) => ({ fn: 'useBankRecord', head: [], tail: a.slice(2) }),
};

const ANSWER_CHECKS = new Set(['refine', 'superRefine', 'transform', 'pipe', 'check', 'preprocess', 'catch', 'overwrite']);

const CHANGES_ANSWER = /^\.(transform|pipe|preprocess|catch|overwrite)\(\)/;
const CUSTOMER_SRC = '/apps/customer/src/';
const customerApi = (file) => `${file.slice(0, file.indexOf(CUSTOMER_SRC))}${CUSTOMER_SRC}shared/api.ts`;

export function checkedCall(s, arg, checks) {
  return (
    (s.shape === 'query' || s.shape === 'mutate') &&
    Boolean(arg) &&
    s.file.includes(CUSTOMER_SRC) &&
    !checks.some((c) => CHANGES_ANSWER.test(c))
  );
}

export const checkedToolCall = (s, checks) => checkedTool(s) && checks.every((c) => /^\.(refine|superRefine|check)\(\)/.test(c));

export function answerChecks(p, node, seen = new Set()) {
  const found = [];
  const visit = (q, n) => {
    if (!n || seen.has(`${q.file}:${n.start}`)) return;
    seen.add(`${q.file}:${n.start}`);
    walk(n, (m) => {
      if (
        m.type === 'CallExpression' &&
        m.callee.type === 'MemberExpression' &&
        !m.callee.computed &&
        ANSWER_CHECKS.has(m.callee.property.name)
      )
        found.push(
          `.${m.callee.property.name}() (${relative(REPO, q.file)}:${q.src.slice(0, m.callee.property.start).split('\n').length})`,
        );
      if (m.type !== 'Identifier') return;
      const parent = q.parents.get(m);
      if (parent?.type === 'MemberExpression' && parent.property === m && !parent.computed) return;
      if (parent?.type === 'Property' && parent.key === m && !parent.computed && !parent.shorthand) return;
      const b = bindingOf(q, m, m.name);
      if (b.kind === 'var' && b.declarator.init) visit(q, b.declarator.init);
      else if (b.kind === 'import' && b.from.startsWith('.')) {
        const file = resolveRelative(q.file, b.from);
        if (!file || !file.includes('/apps/')) return;
        const r = load(file);
        const d = bindingOf(r, r.program, b.imported);
        if (d.kind === 'var' && d.declarator.init) visit(r, d.declarator.init);
      }
    });
  };
  let top = node;
  while (top?.type === 'TSAsExpression' || top?.type === 'TSSatisfiesExpression' || top?.type === 'ParenthesizedExpression')
    top = top.expression;
  if (
    top?.type === 'CallExpression' &&
    top.callee.type === 'Identifier' &&
    !/^@intafaced\/contracts(\/|$)/.test(bindingOf(p, top.callee, top.callee.name).from ?? '')
  )
    found.push(`${top.callee.name}() builds the schema (${relative(REPO, p.file)}:${p.src.slice(0, top.start).split('\n').length})`);
  visit(p, node);
  return [...new Set(found)];
}

export function callText(changes, s, name, takesNone) {
  const p = load(s.file);
  const n = s.node;
  const a = n.arguments;
  const input = takesNone ? 'undefined' : text(p, inputArg(s));
  if ((s.shape === 'query' || s.shape === 'mutate') && s.checked) {
    changes.imp(s.file, relImport(s.file, customerApi(s.file)).replace(/\.js$/, ''), 'callAs');
    const rest = [input, s.checked, ...(a[4] ? [text(p, a[4])] : [])];
    return `callAs(${text(p, n.callee.object)}, ${name}, ${rest.join(', ')})`;
  }
  if (s.shape === 'query' || s.shape === 'mutate') {
    const recv = text(p, n.callee.object);
    const rest = [input, ...(a[4] ? [text(p, a[4])] : [])];
    return `${recv}.call(${name}, ${rest.join(', ')})`;
  }
  if (BUSINESS_FORMS[s.shape]) return businessCall(p, s, name, input);
  if (toolShape(s)) {
    const { fn, args: rest } = toolCall(changes, s, name, input);
    return `${fn}(${rest.map((x) => (typeof x === 'string' ? x : text(p, x))).join(', ')})`;
  }
  if (RECORD_FORMS[s.shape]) {
    const { fn, head, tail } = RECORD_FORMS[s.shape](s, a);
    if (s.wrapperFrom) changes.imp(s.file, s.wrapperFrom, fn);
    return `${fn}(${[...head.map((x) => text(p, x)), name, input, ...tail.map((x) => text(p, x))].join(', ')})`;
  }
  const fn = s.reader ? 'founderRecordRead' : 'founderRecordCall';
  const rest = [text(p, a[0]), name, input, ...(s.reader ? [text(p, a[5])] : []), ...(a[6] ? [text(p, a[6])] : [])];
  changes.imp(s.file, s.founderCallFrom, fn);
  return `${fn}(${rest.join(', ')})`;
}

export function rewriteSite(changes, s, name, spec, takesNone) {
  const n = s.node;
  const schemaArg = schemaArgOf(s);
  if (schemaArg?.type === 'Identifier' && !s.checked) {
    const f = changes.of(s.file);
    f.schemas ??= new Map();
    if (!f.schemas.has(schemaArg.name)) f.schemas.set(schemaArg.name, new Set());
    f.schemas.get(schemaArg.name).add(name);
  }
  if (s.shape === 'desk-read') {
    const props = s.obj.properties;
    for (const d of s.drop) {
      const i = props.indexOf(d);
      if (props[i + 1]) changes.edit(s.file, d.start, props[i + 1].start, '');
      else changes.edit(s.file, props[i - 1].end, d.end, '');
    }
    changes.edit(s.file, n.start, n.end, `...${s.helper}(${name})`);
    if (s.helperFrom) changes.imp(s.file, s.helperFrom, s.helper);
    changes.imp(s.file, spec, name);
    return;
  }
  if (s.shape === 'ops-entry') {
    const edit = { start: n.start, end: n.end, text: `record: ${name}` };
    changes.of(s.file).edits.push(edit);
    changes.imp(s.file, spec, name);
    const f = changes.of(s.file);
    f.tables ??= new Map();
    if (!f.tables.has(s.table)) f.tables.set(s.table, { site: s, moved: [] });
    f.tables.get(s.table).moved.push({ s, edit, takesNone });
    return;
  }
  if (s.shape === 'write-spec') {
    if (s.fan) return fanBranch(changes, s, name, spec, takesNone);
    changes.edit(s.file, n.start, n.end, `record: ${name}`);
    changes.imp(s.file, spec, name);
    return;
  }
  if (s.wrapper) return wrapperBranch(changes, s, name, spec);
  if (s.fan) return fanBranch(changes, s, name, spec, takesNone);
  changes.edit(s.file, n.start, n.end, callText(changes, s, name, takesNone));
  changes.imp(s.file, spec, name);
}

function writeRecords(opts, file, recs, closure, placed, pending) {
  const fresh = pending === undefined && !existsSync(file);
  const svc = opts.service;
  const lines = [];
  const imports = new Map();
  const imp = (spec, name) => {
    if (!imports.has(spec)) imports.set(spec, new Set());
    imports.get(spec).add(name);
  };
  imp('zod', 'z');
  imp('./procedure.js', 'defineProcedure');
  if (recs.some((r) => !r.chain.input)) imp('./procedure.js', 'NO_INPUT');
  for (const [local, c] of closure.fromContracts) {
    if (c.file === file) continue;
    imp(
      `./${basename(c.file).replace(/\.ts$/, '.js')}`,
      `${c.typeOnly ? 'type ' : ''}${c.imported === local ? local : `${c.imported} as ${local}`}`,
    );
  }
  for (const [spec, names] of closure.fromPackages) for (const n of names) if (!(spec === 'zod' && n === 'z')) imp(spec, n);
  for (const m of placed) if (m.file !== file) imp(`./${basename(m.file).replace(/\.ts$/, '.js')}`, m.name);
  const importText = [...imports]
    .map(
      ([spec, names]) =>
        `import { ${[...names].sort((x, y) => (x === 'z' ? -1 : y === 'z' ? 1 : x.localeCompare(y))).join(', ')} } from '${spec}';`,
    )
    .join('\n');
  const segs = recs[0].path.split('.');
  const area = segs.slice(0, Math.min(recs[0].fileDepth ?? 1, segs.length - 1)).join('.');
  if (fresh) {
    lines.push(
      importText,
      '',
      MARK,
      opts.callersOnly
        ? `/** ${svc} \`${area}.*\`, one record per call, written from its router while its Rust port is in flight: every app caller calls it by its record, and the router keeps its own schemas until the port's switch. */`
        : `/** ${svc} \`${area}.*\`, one record per call: ${svc} mounts each (\`mountRecord\`) and every app caller calls it by its record. */`,
      '',
    );
    lines.push(`const base = { service: '${svc}', module: '${opts.module}', transport: 'trpc' } as const;`, '');
  }
  for (const m of closure.moved) lines.push(m.text, '');
  for (const r of recs) {
    const { p } = r.proc;
    const doc = leadingDoc(p, r.proc.prop?.type === 'Property' ? r.proc.prop : r.proc.node);
    if (doc) lines.push(doc.replace(/^\s+\*/gm, ' *'));
    lines.push(
      `export const ${r.name} = defineProcedure({`,
      '  ...base,',
      `  name: '${opts.module}.${r.path}',`,
      `  kind: '${r.chain.kind}',`,
      `  path: '${r.path}',`,
      `  access: ${r.chain.guard.text},`,
      `  refusals: ${r.reader.refusals ? JSON.stringify(r.reader.refusals).replace(/"/g, "'").replace(/','/g, "', '").replace(/':'/g, "': '") : '{}'},`,
      `  input: ${r.chain.input ? exactInput(p, r.chain.input, lines, r.path) : 'NO_INPUT'},`,
      `  output: ${outputText(r, text(r.chain.outputP ?? p, r.chain.output))},`,
      `  samples: ${r.chain.input ? "[{ verdict: 'accept', input: {} }, { verdict: 'refuse', input: 42 }]" : "[{ verdict: 'accept' }]"},`,
      '});',
      '',
    );
  }
  let body = lines.join('\n');
  if (!fresh) {
    const old = pending ?? readFileSync(file, 'utf8');
    body = `${mergeImports(old, imports)}\n${body}`;
  }
  return body;
}

export function writeSchemas(opts, file, closure, pending) {
  const fresh = pending === undefined && !existsSync(file);
  const imports = new Map([['zod', new Set(['z'])]]);
  const self = `./${basename(file).replace(/\.ts$/, '.js')}`;
  const imp = (spec, name) => {
    if (spec === self) return;
    if (!imports.has(spec)) imports.set(spec, new Set());
    imports.get(spec).add(name);
  };
  for (const [local, c] of closure.fromContracts)
    imp(
      `./${basename(c.file).replace(/\.ts$/, '.js')}`,
      `${c.typeOnly ? 'type ' : ''}${c.imported === local ? local : `${c.imported} as ${local}`}`,
    );
  for (const [spec, names] of closure.fromPackages) for (const n of names) if (!(spec === 'zod' && n === 'z')) imp(spec, n);
  for (const [name, home] of closure.fromRecords ?? []) imp(`./${basename(home).replace(/\.ts$/, '.js')}`, name);
  const decls = closure.moved.map((m) => `${m.inline ? m.text.replace(/\nconst /, '\nexport const ') : m.text}\n`).join('\n');
  if (fresh) {
    const head = [...imports].map(([spec, names]) => `import { ${[...names].join(', ')} } from '${spec}';`).join('\n');
    const why = opts.callersOnly
      ? `copied from the service's router while its Rust port is in flight (the router keeps its own until the port's switch)`
      : 'moved from the service so the records and every caller read one copy';
    return `${head}\n\n${MARK}\n/** The schemas ${opts.service}'s records share, ${why}. */\n\n${decls}`;
  }
  return `${mergeImports(pending ?? readFileSync(file, 'utf8'), imports)}\n${decls}`;
}

function exactInput(p, node, lines, path) {
  const src = text(p, node);
  const outer =
    node.type === 'CallExpression' && node.callee.type === 'MemberExpression' && node.callee.property.name === 'prefault'
      ? node
      : undefined;
  if (outer) {
    const local = `${path.replace(/\.(\w)/g, (_, c) => c.toUpperCase())}Input`;
    lines.splice(lines.length - (lines.at(-1)?.startsWith('/**') ? 1 : 0), 0, `const ${local} = ${text(p, outer.callee.object)};`, '');
    return `${local}.default(${local}.parse(${text(p, outer.arguments[0])}))`;
  }
  let nested = false;
  walk(node, (n) => {
    if (n.type === 'CallExpression' && n.callee.type === 'MemberExpression' && n.callee.property.name === 'prefault') nested = true;
  });
  if (nested) throw new Error(`${path}: a .prefault() inside the input; move it by hand`);
  return src;
}

function mergeImports(old, imports) {
  let out = old;
  const have = new Set(
    [...old.matchAll(/^import (?:type )?\{([^}]*)\} from/gm)].flatMap((m) =>
      m[1].split(',').map((x) =>
        x
          .trim()
          .replace(/^type /, '')
          .split(/ as /)
          .pop(),
      ),
    ),
  );
  for (const [spec, wanted] of imports) {
    const names = new Set(
      [...wanted].filter(
        (n) =>
          !have.has(
            n
              .replace(/^type /, '')
              .split(/ as /)
              .pop(),
          ),
      ),
    );
    if (names.size === 0) continue;
    const re = new RegExp(`import \\{([^}]*)\\} from '${spec.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}';`);
    const m = re.exec(out);
    if (m) {
      const have = new Set(
        m[1]
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      );
      for (const n of names) have.add(n);
      out = out.replace(re, `import { ${[...have].join(', ')} } from '${spec}';`);
    } else {
      const lastImport = [...out.matchAll(/^import [^;]+;\n/gm)].at(-1);
      const at = lastImport ? lastImport.index + lastImport[0].length : 0;
      out = `${out.slice(0, at)}import { ${[...names].join(', ')} } from '${spec}';\n${out.slice(at)}`;
    }
  }
  return out;
}

function write(result) {
  const touched = [];
  const imported = new Map([...result.changes.files.keys()].filter((f) => !f.startsWith(CONTRACTS)).map((f) => [f, importedFrom(f)]));
  for (const [file, body] of result.created) {
    writeFileSync(file, brandAssetIds(body, existsSync(file) ? unbranded(readFileSync(file, 'utf8')).length : 0));
    touched.push(file);
  }
  for (const [file, ch] of result.changes.files) {
    const p = load(file);
    let src = applyEdits(p.src, ch.edits);
    src = mergeImports(src, ch.imports);
    if (ch.exports.size) src = `${src.trimEnd()}\nexport { ${[...ch.exports].join(', ')} };\n`;
    writeFileSync(file, src);
    forget(file);
    touched.push(file);
  }
  for (const [file, ch] of result.changes.files) if (ch.schemas) retype(file, ch.schemas);
  for (const file of touched) {
    if (file.startsWith(CONTRACTS)) continue;
    for (let was = ''; was !== readFileSync(file, 'utf8');) {
      was = readFileSync(file, 'utf8');
      pruneSchemas(file);
      pruneBuilders(file);
    }
  }
  const sources = new Set();
  for (const file of touched) {
    if (file.startsWith(CONTRACTS)) continue;
    const before = imported.get(file) ?? importedFrom(file);
    pruneImports(file);
    const after = importedFrom(file);
    for (const [name, src] of before) if (!after.has(name) && src) sources.add(src);
  }
  for (const file of touched) if (file.startsWith(CONTRACTS)) pruneImports(file);
  for (const [file, ch] of result.changes.files) if (ch.exports.size) pruneReExports(file, ch.exports, (name) => importersOf(file, name));
  for (const src of sources) {
    const was = readFileSync(src, 'utf8');
    pruneSchemas(src);
    if (readFileSync(src, 'utf8') !== was) {
      pruneImports(src);
      if (!touched.includes(src)) touched.push(src);
    }
  }
  if (touched.length)
    execFileSync(join(REPO, 'node_modules/.bin/prettier'), ['--write', '--log-level', 'warn', ...touched], {
      stdio: ['ignore', 'inherit', 'inherit'],
    });
  return touched;
}

function importersOf(file, name) {
  const stem = basename(file).replace(/\.tsx?$/, '');
  try {
    return execFileSync('git', ['grep', '-l', '-w', name, '--', 'apps', 'packages', 'services'], {
      cwd: REPO,
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
    })
      .split('\n')
      .filter(
        (f) => /\.(c|m)?[jt]sx?$/.test(f) && !f.endsWith('.d.ts') && join(REPO, f) !== file && importsFile(join(REPO, f), file, stem, name),
      );
  } catch (e) {
    if (e.status === 1 && !e.stdout) return [];
    throw e;
  }
}

export function importsFile(from, file, stem, name) {
  const app = from.match(/^(.*\/apps\/[^/]+)\//)?.[1];
  const isFile = (spec) =>
    spec.startsWith('.')
      ? resolveRelative(from, spec) === file
      : spec.startsWith('@/') && app
        ? resolveRelative(join(app, 'src', 'x.ts'), `./${spec.slice(2)}`) === file
        : new RegExp(`/${stem}(\\.js)?$`).test(spec);
  forget(from);
  try {
    return importsBy(load(from), isFile, name);
  } finally {
    forget(from);
  }
}

function importsBy(p, isFile, name) {
  for (const stmt of p.program.body) {
    if (!stmt.source || !isFile(stmt.source.value)) continue;
    if (stmt.type === 'ExportAllDeclaration') return true;
    for (const sp of stmt.specifiers ?? []) {
      if (stmt.type === 'ExportNamedDeclaration' && (sp.local.name ?? sp.local.value) === name) return true;
      if (sp.type === 'ImportSpecifier' && (sp.imported.name ?? sp.imported.value) === name) return true;
      if (sp.type === 'ImportNamespaceSpecifier') {
        let read = false;
        walk(p.program, (n) => {
          if (read) return false;
          if (
            n.type === 'MemberExpression' &&
            !n.computed &&
            n.object.type === 'Identifier' &&
            n.object.name === sp.local.name &&
            n.property.name === name
          )
            read = true;
        });
        if (read) return true;
      }
      if (sp.type === 'ImportDefaultSpecifier' && name === 'default') return true;
    }
  }
  return false;
}

function retype(file, schemas) {
  forget(file);
  const p = load(file);
  const edits = [];
  let used = false;
  const importers = (name) => importersOf(file, name);
  const valueReads = (name) => {
    let n = 0;
    walk(p.program, (node, parent) => {
      if (node.type === 'TSTypeQuery') return false;
      if (node.type !== 'Identifier' || node.name !== name) return;
      if (parent?.type === 'VariableDeclarator' && parent.id === node) return;
      if (parent?.type === 'ExportSpecifier' || parent?.type === 'ImportSpecifier') return;
      if (parent?.type === 'MemberExpression' && parent.property === node && !parent.computed) return;
      if (parent?.type === 'Property' && parent.key === node && !parent.shorthand) return;
      n++;
    });
    return n;
  };
  const kept = new Set();
  for (const [schema, recs] of schemas) {
    if (recs.size !== 1) continue;
    if (valueReads(schema) > 0 || importers(schema).length > 0) {
      kept.add(schema);
      continue;
    }
    const rec = [...recs][0];
    walk(p.program, (n) => {
      if (n.type !== 'TSTypeReference' || n.typeName?.type !== 'TSQualifiedName') return;
      const q = n.typeName;
      if (q.left?.name !== 'z' || !['infer', 'output', 'TypeOf'].includes(q.right?.name)) return;
      const arg = (n.typeArguments ?? n.typeParameters)?.params?.[0];
      if (arg?.type !== 'TSTypeQuery' || arg.exprName?.name !== schema) return;
      edits.push({ start: n.start, end: n.end, text: `ProcedureOutput<typeof ${rec}>` });
      used = true;
      return false;
    });
  }
  const retyped = new Set([...schemas].filter(([schema, recs]) => recs.size === 1 && !kept.has(schema)).map(([schema]) => schema));
  for (const stmt of p.program.body) {
    if (stmt.type !== 'ExportNamedDeclaration' || stmt.declaration || stmt.source) continue;
    const keep = stmt.specifiers.filter((sp) => !retyped.has(sp.local.name) || importers(sp.exported.name ?? sp.exported.value).length > 0);
    if (keep.length === stmt.specifiers.length) continue;
    edits.push(
      keep.length === 0
        ? { start: statementStart(p, stmt), end: statementEnd(p, stmt), text: '' }
        : { start: stmt.start, end: stmt.end, text: `export { ${keep.map((sp) => text(p, sp)).join(', ')} };` },
    );
  }
  if (!edits.length) return;
  let src = applyEdits(p.src, edits);
  if (used) src = mergeImports(src, new Map([['@intafaced/contracts/procedure', new Set(['type ProcedureOutput'])]]));
  writeFileSync(file, src);
  forget(file);
}

function pureSchema(n, schemas = new Set(['z'])) {
  const pure = (x) => pureSchema(x, schemas);
  if (!n) return true;
  switch (n.type) {
    case 'Identifier':
    case 'Literal':
    case 'TemplateLiteral':
    case 'ArrowFunctionExpression':
    case 'FunctionExpression':
      return true;
    case 'MemberExpression':
      return !n.computed && pure(n.object);
    case 'ObjectExpression':
      return n.properties.every((x) => (x.type === 'SpreadElement' ? pure(x.argument) : !x.computed && pure(x.value)));
    case 'ArrayExpression':
      return n.elements.every((x) => pure(x?.type === 'SpreadElement' ? x.argument : x));
    case 'CallExpression': {
      let root = n.callee;
      while (root.type === 'MemberExpression' || root.type === 'CallExpression')
        root = root.type === 'MemberExpression' ? root.object : root.callee;
      return (
        root.type === 'Identifier' &&
        schemas.has(root.name) &&
        n.callee.type === 'MemberExpression' &&
        pure(n.callee.object) &&
        n.arguments.every((x) => pure(x))
      );
    }
    case 'TSAsExpression':
    case 'TSSatisfiesExpression':
      return pure(n.expression);
    default:
      return false;
  }
}

export function pruneSchemas(file) {
  for (;;) {
    forget(file);
    const p = load(file);
    const edits = [];
    const decl = (top) => {
      const stmt = top.type === 'ExportNamedDeclaration' && top.declaration ? top.declaration : top;
      return stmt.type === 'VariableDeclaration' && stmt.kind === 'const' && stmt.declarations.length === 1
        ? stmt.declarations[0]
        : undefined;
    };
    const schemas = new Set(['z']);
    for (const top of p.program.body)
      if (top.type === 'ImportDeclaration')
        for (const sp of top.specifiers ?? []) if (/[sS]chema$/.test(sp.local.name)) schemas.add(sp.local.name);
    for (let grew = true; grew;) {
      grew = false;
      for (const top of p.program.body) {
        const d = decl(top);
        if (d?.id.type === 'Identifier' && !schemas.has(d.id.name) && d.init?.type === 'CallExpression' && pureSchema(d.init, schemas)) {
          schemas.add(d.id.name);
          grew = true;
        }
      }
    }
    for (const top of p.program.body) {
      const exported = top.type === 'ExportNamedDeclaration' && top.declaration;
      const stmt = exported ? top.declaration : top;
      if (stmt.type !== 'VariableDeclaration' || stmt.kind !== 'const' || stmt.declarations.length !== 1) continue;
      const d = stmt.declarations[0];
      const kind = d.init?.type;
      if (d.id.type !== 'Identifier' || !/^(CallExpression|Identifier|MemberExpression)$/.test(kind ?? '') || !pureSchema(d.init, schemas))
        continue;
      if (exported && importersOf(file, d.id.name).length) continue;
      const read = usedOutside(p, d.id.name, [{ start: top.start, end: top.end }]);
      if (read && exported) edits.push({ start: top.start, end: stmt.start, text: '' });
      else if (!read) edits.push({ start: statementStart(p, top), end: statementEnd(p, top), text: '' });
    }
    if (!edits.length) return;
    writeFileSync(file, applyEdits(p.src, edits));
  }
}

const plain = (n) => n?.type === 'Literal' || (n?.type === 'TSAsExpression' && n.expression.type === 'Literal');

export function pruneBuilders(file) {
  for (;;) {
    forget(file);
    const p = load(file);
    const edits = [];
    walk(p.program, (n, parent) => {
      if (n.type !== 'VariableDeclaration' || n.kind !== 'const' || n.declarations.length !== 1) return;
      if (parent?.type === 'ExportNamedDeclaration' || /For(In|Of)?Statement$/.test(parent?.type ?? '')) return false;
      const d = n.declarations[0];
      const init = d.init?.type === 'TSAsExpression' ? d.init.expression : d.init;
      const builder = init?.type === 'CallExpression' && init.callee.type === 'Identifier' && /Procedure(For)?$/.test(init.callee.name);
      const guard =
        init?.type === 'ObjectExpression' &&
        init.properties.length > 0 &&
        init.properties.every((q) => q.type === 'Property' && !q.computed && plain(q.value));
      const list = init?.type === 'ArrayExpression' && init.elements.length > 0 && init.elements.every(plain);
      if (d.id.type !== 'Identifier' || !(builder || guard || list)) return false;
      if (!usedOutside(p, d.id.name, [{ start: n.start, end: n.end }]))
        edits.push({ start: statementStart(p, n), end: statementEnd(p, n), text: '' });
      return false;
    });
    if (!edits.length) return;
    writeFileSync(file, applyEdits(p.src, edits));
  }
}

export function importedFrom(file) {
  forget(file);
  const p = load(file);
  const app = file.match(/^(.*\/apps\/[^/]+)\//)?.[1];
  const out = new Map();
  for (const stmt of p.program.body) {
    if (stmt.type !== 'ImportDeclaration') continue;
    const spec = stmt.source.value;
    const src =
      spec.startsWith('@/') && app ? resolveRelative(join(app, 'src', 'x.ts'), `./${spec.slice(2)}`) : resolveRelative(file, spec);
    for (const sp of stmt.specifiers ?? []) {
      out.set(sp.local.name, src);
      if (sp.type === 'ImportNamespaceSpecifier')
        walk(p.program, (n) => {
          if (n.type === 'MemberExpression' && !n.computed && n.object.type === 'Identifier' && n.object.name === sp.local.name)
            out.set(`${sp.local.name}.${n.property.name}`, src);
        });
    }
  }
  return out;
}

export function pruneReExports(file, names, importers) {
  forget(file);
  const p = load(file);
  const bare = new Set([...names].map((n) => n.replace(/^type /, '')));
  const edits = [];
  for (const stmt of p.program.body) {
    if (stmt.type !== 'ExportNamedDeclaration' || stmt.declaration || stmt.source) continue;
    const keep = stmt.specifiers.filter((sp) => !bare.has(sp.local.name) || importers(sp.exported.name ?? sp.exported.value).length > 0);
    if (keep.length === stmt.specifiers.length) continue;
    edits.push(
      keep.length === 0
        ? { start: statementStart(p, stmt), end: statementEnd(p, stmt), text: '' }
        : { start: stmt.start, end: stmt.end, text: `export { ${keep.map((sp) => text(p, sp)).join(', ')} };` },
    );
  }
  if (!edits.length) return;
  writeFileSync(file, applyEdits(p.src, edits));
  forget(file);
}

export function pruneImports(file) {
  forget(file);
  const p = load(file);
  const edits = [];
  for (const stmt of p.program.body) {
    if (stmt.type !== 'ImportDeclaration' || !stmt.specifiers?.length) continue;
    const keep = stmt.specifiers.filter((s) => usedOutside(p, s.local.name, [{ start: stmt.start, end: stmt.end }]));
    if (keep.length === stmt.specifiers.length) continue;
    if (keep.length === 0) {
      edits.push({ start: stmt.start, end: statementEnd(p, stmt), text: '' });
      continue;
    }
    const def = keep.find((s) => s.type === 'ImportDefaultSpecifier');
    const ns = keep.find((s) => s.type === 'ImportNamespaceSpecifier');
    const named = keep.filter((s) => s.type === 'ImportSpecifier').map((s) => text(p, s));
    const head = stmt.importKind === 'type' ? 'import type ' : 'import ';
    const parts = [def ? def.local.name : null, ns ? text(p, ns) : null, named.length ? `{ ${named.join(', ')} }` : null].filter(Boolean);
    edits.push({ start: stmt.start, end: stmt.end, text: `${head}${parts.join(', ')} from '${stmt.source.value}';` });
  }
  if (edits.length) {
    writeFileSync(file, applyEdits(p.src, edits));
    forget(file);
  }
}

function withRouterFrom(opts, fn) {
  if (!opts.fromRev) return fn();
  const dir = join(REPO, 'services', opts.service);
  if (existsSync(dir)) throw new Error(`${dir} exists: --from-rev reads a router the checkout no longer has`);
  execFileSync('sh', ['-c', `git archive "$1" "services/$2" | tar -x`, 'sh', opts.fromRev, opts.service], { cwd: REPO });
  try {
    return fn();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function portInFlight(service, root = REPO) {
  if (!existsSync(join(root, 'crates', service)) || !existsSync(join(root, 'services', service))) return null;
  return `${service}'s Rust port is in flight (crates/${service} is beside services/${service}): the codemod does not rewrite its TypeScript router while it is. Move only its callers with --callers-only, or leave its calls by name; once its switch deletes services/${service}, run this with --door and --from-rev, as for svc-academy.`;
}

export function portRefusal(opts, root = REPO) {
  const inFlight = portInFlight(opts.service, root);
  if (inFlight && !opts.callersOnly) return { code: 3, why: inFlight };
  if (!inFlight && opts.callersOnly)
    return { code: 2, why: `--callers-only is for a service whose Rust port is in flight, and ${opts.service}'s is not: run without it` };
  return null;
}

export function serviceFiles(files, root = REPO) {
  return files.filter((f) => /^(services|crates)\/svc-[^/]+\//.test(relative(root, resolve(root, f))));
}

export function holdCallersOnly(files, root = REPO) {
  const bad = serviceFiles(files, root);
  if (bad.length)
    throw new Error(
      `--callers-only touched a service mid-port, which it never may:\n${bad.map((f) => relative(root, resolve(root, f))).join('\n')}`,
    );
}

function main() {
  const opts = args(process.argv.slice(2));
  const refused = portRefusal(opts);
  if (refused) {
    console.error(refused.why);
    process.exit(refused.code);
  }
  withRouterFrom(opts, () => report(opts));
}

function report(opts) {
  const planned = plan(opts);
  const result = build(opts, planned);
  if (opts.fromRev) for (const f of result.changes.files.keys()) if (f.startsWith(planned.serviceDir)) result.changes.files.delete(f);
  const summary = {
    service: opts.service,
    sites: new Set(planned.sites.map((s) => s.node)).size,
    records: result.done.map((r) => r.name),
    existing: planned.existing.map((e) => e.name),
    rewritten: new Set([...result.done, ...planned.existing].flatMap((r) => r.sites.map((s) => s.node))).size,
    moved: [...result.done, ...planned.existing].map((r) => ({
      path: r.path,
      record: r.name,
      files: [...new Set(r.sites.map((s) => relative(REPO, s.file)))],
    })),
    hand: planned.hand.map((h) => ({
      at: `${relative(REPO, h.site.file)}:${h.site.line}`,
      call: `${h.site.module ?? '?'} ${h.site.path ?? '?'}`,
      why: h.why,
    })),
    problems: result.problems,
  };
  if (opts.callersOnly) holdCallersOnly([...result.changes.files.keys(), ...result.created.keys()]);
  if (opts.write) {
    const touched = write(result);
    if (opts.callersOnly) holdCallersOnly(touched);
    summary.touched = touched.map((f) => relative(REPO, f));
  }
  if (opts.json) writeFileSync(opts.json, JSON.stringify(summary, null, 2));
  console.log(JSON.stringify({ ...summary, hand: summary.hand.length, handSample: summary.hand.slice(0, 15) }, null, 2));
}

if (import.meta.url === `file://${process.argv[1]}`) main();
