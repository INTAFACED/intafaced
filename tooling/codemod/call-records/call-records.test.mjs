// The call-records codemod's own pieces, on small inputs (the codemod itself is proven by its runs: run.mjs).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { removedAtExit } from '../../scripts/temp-dir.test-util.mjs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import {
  answerChecks,
  Changes,
  checkedCall,
  checkedToolCall,
  importedFrom,
  importsFile,
  listItemOf,
  pageOf,
  holdCallersOnly,
  portInFlight,
  portRefusal,
  pruneImports,
  pruneReExports,
  pruneBuilders,
  pruneSchemas,
  recordName,
  rewriteSite,
  schemaArgOf,
  writeSchemas,
} from './index.mjs';
import { answerFromCallers } from './answer.mjs';
import { applyEdits, cachedFiles, forget, freeNames, load, resolveRelative, text } from './ast.mjs';
import { findSites } from './sites.mjs';
import { closureOf } from './closure.mjs';
import { CALL_METHOD, callMethodFor, callsByRecord, doublesIn } from './doubles.mjs';
import { accessText, armsOf, callsOf } from './door.mjs';
import { canon, doorTree, knowRefines, recordsToHold, treeOf } from './door-check.mjs';
import { bankAccepted, doorAccepts, samplesFor } from './samples.mjs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

/** The zod the records use: the one @intafaced/contracts resolves. */
const contractsZod = () =>
  import(pathToFileURL(createRequire(new URL('../../../packages/contracts/package.json', import.meta.url)).resolve('zod')).href);

test('a record is named by its module and path, a leading segment that repeats the module dropped', () => {
  assert.equal(recordName('bank', 'deposits.addresses.list'), 'BANK_DEPOSITS_ADDRESSES_LIST');
  assert.equal(recordName('notify', 'notify.unreadCount'), 'NOTIFY_UNREAD_COUNT');
  assert.equal(recordName('notify', 'statusPage.templates.define'), 'NOTIFY_STATUS_PAGE_TEMPLATES_DEFINE');
});

test('a service whose Rust port is in flight is refused, by name, before anything is read; one not started or switched is not', () => {
  const root = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-port-')));
  for (const d of ['crates/svc-agents', 'services/svc-agents', 'services/svc-bank', 'crates/svc-academy'])
    mkdirSync(join(root, d), { recursive: true });
  assert.match(portInFlight('svc-agents', root) ?? '', /svc-agents's Rust port is in flight/);
  assert.equal(portInFlight('svc-bank', root), null, 'no crate yet: its port has not started');
  assert.equal(portInFlight('svc-academy', root), null, 'switched: its TypeScript is gone, the door path (--from-rev) runs');
  // Mid-port, only --callers-only runs; and --callers-only runs only mid-port.
  assert.equal(portRefusal({ service: 'svc-agents' }, root)?.code, 3);
  assert.equal(portRefusal({ service: 'svc-agents', callersOnly: true }, root), null);
  assert.match(portRefusal({ service: 'svc-bank', callersOnly: true }, root)?.why ?? '', /svc-bank's is not: run without it/);
  // Planted: a callers-only run that touched a service or its crate fails, naming the file; one that touched only callers and contracts does not.
  assert.throws(() => holdCallersOnly([join(root, 'services/svc-agents/src/router.ts')], root), /services\/svc-agents\/src\/router\.ts/);
  assert.throws(() => holdCallersOnly([join(root, 'crates/svc-agents/src/door/calls.rs')], root), /crates\/svc-agents/);
  holdCallersOnly([join(root, 'apps/customer/src/a.ts'), join(root, 'packages/contracts/src/agents-own-procedures.ts')], root);
});

/** The codemod, copied into a small repo: svc-agents with its crate beside it, a helper two router files declare, and three callers. */
function agentsRepo(root) {
  const here = new URL('.', import.meta.url).pathname;
  const files = {
    'services/svc-agents/src/errors.ts': 'export const refusalOf: RefusalOf = () => undefined;\n',
    'services/svc-agents/src/router.ts': [
      "import { z } from 'zod';",
      "import { schedulesRouter } from './schedules.js';",
      'const idInput = z.object({ id: z.string().min(1) });',
      'const agentOut = z.object({ id: z.string(), name: z.string() });',
      'export function createAgentsRouter() {',
      "  return router({ own: router({ get: scopedProcedure('agents:read').input(idInput).output(agentOut).query(({ input }) => get(input)), schedules: schedulesRouter }) });",
      '}',
      '',
    ].join('\n'),
    // A second router file declaring the same idInput the same way (svc-agents' own/automation-routes.ts).
    'services/svc-agents/src/schedules.ts': [
      "import { z } from 'zod';",
      'const idInput = z.object({ id: z.string().min(1) });',
      "export const schedulesRouter = router({ list: scopedProcedure('agents:read').input(idInput).output(z.array(z.string())).query(() => []) });",
      '',
    ].join('\n'),
    'crates/svc-agents/src/lib.rs': '// the port\n',
    'apps/customer/src/features/agents/agent.ts': [
      "import { z } from 'zod';",
      'const agent = z.object({ id: z.string(), name: z.string() });',
      "export const a = (api) => api.query('agents', 'own.get', { id: 'x' }, agent);",
      "export const b = (api) => api.query('agents', 'own.gone', { id: 'x' }, agent);",
      "export const c = (api) => api.query('agents', 'own.schedules.list', { id: 'x' }, z.array(z.string()));",
      '',
    ].join('\n'),
  };
  for (const [f, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, f)), { recursive: true });
    writeFileSync(join(root, f), body);
  }
  mkdirSync(join(root, 'tooling/codemod'), { recursive: true });
  mkdirSync(join(root, 'packages/contracts/src'), { recursive: true });
  // An earlier run already copied the router's idInput into the shared file (svc-agents' own.schedules.list rerun).
  writeFileSync(
    join(root, 'packages/contracts/src/agents-call-schemas.ts'),
    "import { z } from 'zod';\n\n/** Copied by an earlier run. */\nexport const idInput = z.object({ id: z.string().min(1) });\n",
  );
  execFileSync('cp', ['-R', here.replace(/\/$/, ''), join(root, 'tooling/codemod/call-records')]);
  execFileSync('cp', [join(here, '../../../packages/contracts/package.json'), join(root, 'packages/contracts/package.json')]);
  execFileSync('ln', ['-s', join(here, '../../../node_modules'), join(root, 'node_modules')]);
  writeFileSync(join(root, '.gitignore'), 'node_modules\n');
  const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8' });
  git('init', '-q');
  git('add', '.');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'mid-port');
  return git;
}

test('--callers-only moves a caller of a service mid-port to a record written from its router, leaves a near case, and never touches the service or its crate', () => {
  const root = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-callers-')));
  const git = agentsRepo(root);
  const index = join(root, 'tooling/codemod/call-records/index.mjs');
  const run = (...a) => execFileSync('node', [index, '--module', 'agents', ...a], { cwd: root, encoding: 'utf8', stdio: 'pipe' });
  // Without the mode the service is still refused, by name, exit 3.
  assert.throws(
    () => run('--write'),
    (e) => e.status === 3 && /Rust port is in flight/.test(e.stderr),
  );
  run('--callers-only', '--write', '--json', join(root, '.git/summary.json'));
  const summary = JSON.parse(readFileSync(join(root, '.git/summary.json'), 'utf8'));
  assert.deepEqual(
    summary.records.sort(),
    ['AGENTS_OWN_GET', 'AGENTS_OWN_SCHEDULES_LIST'],
    'two router files with one idInput as written clash with nothing',
  );
  assert.deepEqual(
    summary.hand.map((h) => h.call),
    ['agents own.gone'],
  );
  const caller = readFileSync(join(root, 'apps/customer/src/features/agents/agent.ts'), 'utf8');
  assert.match(caller, /export const a = \(api\) => api\.call\(AGENTS_OWN_GET, \{ id: ["']x["'] \}\);/);
  assert.match(
    caller,
    /export const b = \(api\) => api\.query\(["']agents["'], ["']own\.gone["']/,
    'the near case, a path the router has not, stays',
  );
  // The service and its crate are as they were: the router keeps its own schemas and mounts nothing.
  assert.equal(git('status', '--porcelain', '--', 'services', 'crates'), '');
  // The record's input and answer are the router's own declarations, copied as written.
  const shared = readFileSync(join(root, 'packages/contracts/src/agents-call-schemas.ts'), 'utf8');
  assert.equal(
    shared.match(/export const idInput = z\.object\(\{ id: z\.string\(\)\.min\(1\) \}\);/g)?.length,
    1,
    'the copy already there is the one',
  );
  assert.match(shared, /export const agentOut = z\.object\(\{ id: z\.string\(\), name: z\.string\(\) \}\);/);
  const record = readFileSync(join(root, 'packages/contracts/src/agents-own-procedures.ts'), 'utf8');
  assert.match(record, /input: idInput,\s+output: agentOut,/);
  assert.doesNotMatch(record, /const idInput/, 'the record imports the copy already in the shared file, never declares it again');
  assert.match(record, /import \{[^}]*\bidInput\b[^}]*\} from ["']\.\/agents-call-schemas\.js["']/);
  assert.match(record, /access: \{ caller: ["']scope["'], scope: ["']agents:read["'] \}/);
  // A new records file says the codemod wrote it in a doc comment, as every records file does.
  assert.match(record, /^\/\*\* Written by tooling\/codemod\/call-records from the router/m);
  assert.doesNotMatch(record, /^\/\/ Written by/m);
});

test("--door: the router read from the commit before its deletion keeps one copy of a shared helper, and access is the door's", () => {
  const root = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-callers-')));
  const git = agentsRepo(root);
  // The switch: the door serves the calls (svc-agents' calls.rs, nested Scoped), and services/svc-agents is deleted.
  const row = (path) =>
    `    Call {\n        path: "${path}",\n        kind: Kind::Query,\n        access: Access::Scope(Scoped {\n            scope: "agents:read",\n            person: true,\n            module: true,\n        }),\n        pre: Pre::None,\n        post: Post {\n            key: false,\n            sub_account: false,\n            lacks_identity_write: false,\n        },\n        slice: Slice::Runtime,\n        has_input: true,\n    },`;
  mkdirSync(join(root, 'crates/svc-agents/src/door'), { recursive: true });
  writeFileSync(
    join(root, 'crates/svc-agents/src/door/calls.rs'),
    `pub const CALLS: [Call; 2] = [\n${row('own.get')}\n${row('own.schedules.list')}\n];\n`,
  );
  git('rm', '-rq', 'services/svc-agents');
  git('add', '.');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'switch');
  const index = join(root, 'tooling/codemod/call-records/index.mjs');
  execFileSync(
    'node',
    [
      index,
      '--module',
      'agents',
      '--service',
      'svc-agents',
      '--door',
      'crates/svc-agents',
      '--from-rev',
      'HEAD^',
      '--write',
      '--json',
      join(root, '.git/summary.json'),
    ],
    { cwd: root, encoding: 'utf8', stdio: 'pipe' },
  );
  const summary = JSON.parse(readFileSync(join(root, '.git/summary.json'), 'utf8'));
  assert.deepEqual(
    summary.records.sort(),
    ['AGENTS_OWN_GET', 'AGENTS_OWN_SCHEDULES_LIST'],
    'two router files with one idInput as written clash with nothing',
  );
  const shared = readFileSync(join(root, 'packages/contracts/src/agents-call-schemas.ts'), 'utf8');
  assert.equal(shared.match(/export const idInput = /g)?.length, 1, 'the copy already there is the one');
  const record = readFileSync(join(root, 'packages/contracts/src/agents-own-procedures.ts'), 'utf8');
  assert.doesNotMatch(record, /const idInput/, 'the record imports the copy already in the shared file, never declares it again');
  assert.match(record, /access: \{\s*caller: ["']scope["'],\s*scope: ["']agents:read["'],\s*module: ["']agents["'],\s*person: true,?\s*\}/);
  assert.equal(git('status', '--porcelain', '--', 'services', 'crates'), '', 'the router read from the old commit is gone again');
});

test('a helper the shared file names another way lands beside its record once: an earlier copy there with the same text is the one', () => {
  // svc-pay's founderAdmin.ops.notes run: the router's `id` clashes with pay-call-schemas.ts's own `id`, so it goes to the
  // record file, which an earlier run already gave the same `id`. Writing it again broke the contracts build.
  const root = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-here-')));
  const here = new URL('.', import.meta.url).pathname;
  const mark = '// Written by tooling/codemod/call-records from the router; edit freely, the codemod only appends.';
  const files = {
    'services/svc-notes/src/errors.ts': 'export const refusalOf: RefusalOf = () => undefined;\n',
    'services/svc-notes/src/router.ts': [
      "import { z } from 'zod';",
      'const id = z.string().guid();',
      'const noteOut = z.object({ noteId: z.string() });',
      'export function createNotesRouter() {',
      "  return router({ own: router({ get: scopedProcedure('notes:read').input(z.object({ noteId: id })).output(noteOut).query(({ input }) => get(input)) }) });",
      '}',
      '',
    ].join('\n'),
    'apps/customer/src/features/notes/note.ts': [
      "import { z } from 'zod';",
      "export const a = (api) => api.query('notes', 'own.get', { noteId: 'x' }, z.object({ noteId: z.string() }));",
      '',
    ].join('\n'),
    'packages/contracts/src/notes-call-schemas.ts': "import { z } from 'zod';\n\nexport const id = z.string().min(1);\n",
    'packages/contracts/src/notes-own-procedures.ts': [
      "import { z } from 'zod';",
      "import { defineProcedure } from './procedure.js';",
      '',
      mark,
      '',
      'export const id = z.string().guid();',
      '',
    ].join('\n'),
  };
  for (const [f, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, f)), { recursive: true });
    writeFileSync(join(root, f), body);
  }
  mkdirSync(join(root, 'tooling/codemod'), { recursive: true });
  execFileSync('cp', ['-R', here.replace(/\/$/, ''), join(root, 'tooling/codemod/call-records')]);
  execFileSync('cp', [join(here, '../../../packages/contracts/package.json'), join(root, 'packages/contracts/package.json')]);
  execFileSync('ln', ['-s', join(here, '../../../node_modules'), join(root, 'node_modules')]);
  writeFileSync(join(root, '.gitignore'), 'node_modules\n');
  const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8' });
  git('init', '-q');
  git('add', '.');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'before');
  const index = join(root, 'tooling/codemod/call-records/index.mjs');
  execFileSync('node', [index, '--module', 'notes', '--write', '--json', join(root, '.git/summary.json')], {
    cwd: root,
    encoding: 'utf8',
    stdio: 'pipe',
  });
  const summary = JSON.parse(readFileSync(join(root, '.git/summary.json'), 'utf8'));
  assert.deepEqual(summary.records, ['NOTES_OWN_GET']);
  const record = readFileSync(join(root, 'packages/contracts/src/notes-own-procedures.ts'), 'utf8');
  assert.equal(record.match(/export const id = z\.string\(\)\.guid\(\);/g)?.length, 1, 'the copy already there is the one');
  assert.match(record, /export const NOTES_OWN_GET = defineProcedure/);
  assert.doesNotMatch(
    readFileSync(join(root, 'packages/contracts/src/notes-call-schemas.ts'), 'utf8'),
    /guid/,
    "the shared file keeps its own id and takes none of the router's",
  );
});

test('a helper name taken in the record file or the shared file never lands twice: the record reuses its copy, takes the free file, or moves to its sub-area file', () => {
  // svc-pay on main (weed project-state#3759): registries and deposit freezes each declare their own networkIdSchema under
  // founderAdmin.*; deposit travel rules declare a userIdSchema the founder-admin record file already holds; mandateView
  // reads pay-subscription-procedures' amountSchema, which the shared file declares otherwise.
  const root = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-clash-')));
  const here = new URL('.', import.meta.url).pathname;
  const files = {
    'services/svc-agents/src/errors.ts': 'export const refusalOf: RefusalOf = () => undefined;\n',
    'services/svc-agents/src/router.ts': [
      "import { z } from 'zod';",
      "import { schedulesRouter } from './schedules.js';",
      "import { feeProcedures } from './fees.js';",
      "import { voidProcedures } from './voids.js';",
      "import { amountSchema } from '@intafaced/contracts/agents-amounts';",
      'const idInput = z.object({ id: z.string().min(1) });',
      'const tagInput = z.object({ tag: z.string() });',
      'export function createAgentsRouter() {',
      '  return router({ own: router({',
      "    get: scopedProcedure('agents:read').input(idInput).output(z.string()).query(() => ''),",
      "    tags: scopedProcedure('agents:read').input(tagInput).output(z.string()).query(() => ''),",
      "    stats: scopedProcedure('agents:read').input(z.object({ amount: amountSchema })).output(z.string()).query(() => ''),",
      '    schedules: schedulesRouter,',
      '    ...feeProcedures(),',
      '    ...voidProcedures(),',
      '  }) });',
      '}',
      '',
    ].join('\n'),
    // The same name, declared otherwise, under the same area.
    'services/svc-agents/src/schedules.ts': [
      "import { z } from 'zod';",
      'const idInput = z.object({ id: z.string().uuid() });',
      "export const schedulesRouter = router({ list: scopedProcedure('agents:read').input(idInput).output(z.string()).query(() => '') });",
      '',
    ].join('\n'),
    // A third idInput, read by two calls with no sub-area (svc-bank's loans.* read their router's own amountString).
    'services/svc-agents/src/fees.ts': [
      "import { z } from 'zod';",
      'const idInput = z.object({ id: z.string().email() });',
      'export function feeProcedures() {',
      '  return {',
      "    fee: scopedProcedure('agents:read').input(idInput).output(z.string()).query(() => ''),",
      "    feeRefund: scopedProcedure('agents:write').input(idInput).output(z.string()).mutation(() => ''),",
      '  };',
      '}',
      '',
    ].join('\n'),
    // A fourth, read by a call with no sub-area whose name is taken in its area's second file too: it goes on to the
    // third (svc-bank's loans writes read a third amountString, #3755).
    'services/svc-agents/src/voids.ts': [
      "import { z } from 'zod';",
      'const idInput = z.object({ id: z.string().url() });',
      'export function voidProcedures() {',
      "  return { void: scopedProcedure('agents:write').input(idInput).output(z.string()).mutation(() => '') };",
      '}',
      '',
    ].join('\n'),
    'crates/svc-agents/src/lib.rs': '// the port\n',
    'apps/customer/src/features/agents/agent.ts': [
      "import { z } from 'zod';",
      "export const a = (api) => api.query('agents', 'own.get', { id: 'x' }, z.string());",
      "export const b = (api) => api.query('agents', 'own.schedules.list', { id: 'x' }, z.string());",
      "export const c = (api) => api.query('agents', 'own.tags', { tag: 'x' }, z.string());",
      "export const d = (api) => api.query('agents', 'own.stats', { amount: '1' }, z.string());",
      "export const e = (api) => api.query('agents', 'own.fee', { id: 'a@b.c' }, z.string());",
      "export const f = (api) => api.mutate('agents', 'own.feeRefund', { id: 'a@b.c' }, z.string());",
      "export const g = (api) => api.mutate('agents', 'own.void', { id: 'https://x' }, z.string());",
      '',
    ].join('\n'),
    // An earlier run's record file, already holding tagInput as the router writes it.
    'packages/contracts/src/agents-own-procedures.ts': [
      "import { z } from 'zod';",
      '',
      '// Written by tooling/codemod/call-records from the router; edit freely, the codemod only appends.',
      'export const tagInput = z.object({ tag: z.string() });',
      '',
    ].join('\n'),
    // The shared file declares its own amountSchema; the router reads another contracts file's.
    'packages/contracts/src/agents-call-schemas.ts': "import { z } from 'zod';\n\nexport const amountSchema = z.string();\n",
    'packages/contracts/src/agents-amounts.ts': "import { z } from 'zod';\n\nexport const amountSchema = z.string().regex(/^\\d+$/);\n",
  };
  for (const [f, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, f)), { recursive: true });
    writeFileSync(join(root, f), body);
  }
  mkdirSync(join(root, 'tooling/codemod'), { recursive: true });
  execFileSync('cp', ['-R', here.replace(/\/$/, ''), join(root, 'tooling/codemod/call-records')]);
  execFileSync('cp', [join(here, '../../../packages/contracts/package.json'), join(root, 'packages/contracts/package.json')]);
  execFileSync('ln', ['-s', join(here, '../../../node_modules'), join(root, 'node_modules')]);
  writeFileSync(join(root, '.gitignore'), 'node_modules\n');
  const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8' });
  git('init', '-q');
  git('add', '.');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'mid-port');
  const index = join(root, 'tooling/codemod/call-records/index.mjs');
  execFileSync('node', [index, '--module', 'agents', '--callers-only', '--write', '--json', join(root, '.git/summary.json')], {
    cwd: root,
    stdio: 'pipe',
  });
  const summary = JSON.parse(readFileSync(join(root, '.git/summary.json'), 'utf8'));
  assert.deepEqual(summary.hand, [], 'no call is left for a name clash');
  assert.deepEqual(summary.records.sort(), [
    'AGENTS_OWN_FEE',
    'AGENTS_OWN_FEE_REFUND',
    'AGENTS_OWN_GET',
    'AGENTS_OWN_SCHEDULES_LIST',
    'AGENTS_OWN_STATS',
    'AGENTS_OWN_TAGS',
    'AGENTS_OWN_VOID',
  ]);
  const read = (f) => readFileSync(join(root, 'packages/contracts/src', f), 'utf8');
  // Each file binds each name once: never declared and imported, never declared twice.
  for (const f of [
    'agents-own-procedures.ts',
    'agents-own-schedules-procedures.ts',
    'agents-own-2-procedures.ts',
    'agents-own-3-procedures.ts',
    'agents-call-schemas.ts',
  ]) {
    const src = read(f);
    const imported = [...src.matchAll(/^import (?:type )?\{([^}]*)\} from/gm)].flatMap((m) =>
      m[1].split(',').map((x) => x.trim().split(/ as /).pop()),
    );
    const declared = [...src.matchAll(/^(?:export )?(?:const|function|type) (\w+)/gm)].map((m) => m[1]);
    const all = [...imported, ...declared].filter(Boolean);
    assert.deepEqual(
      all.filter((n, i) => all.indexOf(n) !== i),
      [],
      `${f} binds a name twice:\n${src}`,
    );
  }
  const own = read('agents-own-procedures.ts');
  assert.match(own, /export const AGENTS_OWN_TAGS = [\s\S]*input: tagInput,/, 'the record reads the copy already in its file');
  assert.match(own, /export const AGENTS_OWN_GET = /);
  const sub = read('agents-own-schedules-procedures.ts');
  assert.match(sub, /export const AGENTS_OWN_SCHEDULES_LIST = /);
  // Each record reads its own router's idInput: declared in its file, or imported from the file that declares it.
  const idInputOf = (f) => {
    const src = read(f);
    const from = /import \{[^}]*\bidInput\b[^}]*\} from ["']\.\/([\w-]+)\.js["']/.exec(src)?.[1];
    return from ? idInputOf(`${from}.ts`) : /const idInput = z\.object\(\{ id: z\.string\(\)\.(\w+)\(/.exec(src)?.[1];
  };
  assert.equal(idInputOf('agents-own-schedules-procedures.ts'), 'uuid', 'the schedules record reads its own idInput');
  assert.equal(idInputOf('agents-own-procedures.ts'), 'min', 'the get record reads its own idInput');
  // Two calls with no sub-area whose router's idInput is taken in both files land together in their area's second file.
  const second = read('agents-own-2-procedures.ts');
  assert.match(second, /export const AGENTS_OWN_FEE = [\s\S]*export const AGENTS_OWN_FEE_REFUND = /);
  assert.equal(idInputOf('agents-own-2-procedures.ts'), 'email', "the fee records read their own router's idInput");
  assert.match(second, /svc-agents `own\.\*`/, 'its header names the area, not one call');
  const third = read('agents-own-3-procedures.ts');
  assert.match(third, /export const AGENTS_OWN_VOID = /);
  assert.doesNotMatch(second, /AGENTS_OWN_VOID/);
  assert.equal(idInputOf('agents-own-3-procedures.ts'), 'url', "the void record reads its own router's idInput, in the third file");
  assert.doesNotMatch(
    read('agents-call-schemas.ts'),
    /agents-amounts/,
    'the shared file keeps its own amountSchema, never imports the other',
  );
  const caller = readFileSync(join(root, 'apps/customer/src/features/agents/agent.ts'), 'utf8');
  assert.match(caller, /api\.call\(AGENTS_OWN_SCHEDULES_LIST, /);
  assert.match(caller, /from ["']@intafaced\/contracts\/agents-own-schedules-procedures["']/);
  assert.match(caller, /api\.call\(AGENTS_OWN_FEE, /);
  assert.match(caller, /from ["']@intafaced\/contracts\/agents-own-2-procedures["']/);
});

/** svc-agents mid-port: its router, one caller of each procedure, and the contracts files given, planned with --write. */
function cycleRun(prefix, router, contracts) {
  const root = removedAtExit(mkdtempSync(join(tmpdir(), prefix)));
  const here = new URL('.', import.meta.url).pathname;
  const files = {
    'services/svc-agents/src/errors.ts': 'export const refusalOf: RefusalOf = () => undefined;\n',
    'services/svc-agents/src/router.ts': [
      ...router,
      'export function createAgentsRouter() {',
      '  return router({',
      "    own: router({ recon: scopedProcedure('agents:read').output(figures).query(() => ({ v: '1' })) }),",
      "    misc: router({ get: scopedProcedure('agents:read').output(z.string()).query(() => '') }),",
      '  });',
      '}',
      '',
    ].join('\n'),
    'crates/svc-agents/src/lib.rs': '// the port\n',
    'apps/customer/src/features/agents/agent.ts': [
      "import { z } from 'zod';",
      "export const a = (api) => api.query('agents', 'own.recon', undefined, z.unknown());",
      "export const b = (api) => api.query('agents', 'misc.get', undefined, z.string());",
      '',
    ].join('\n'),
    ...contracts,
  };
  for (const [f, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, f)), { recursive: true });
    writeFileSync(join(root, f), body);
  }
  mkdirSync(join(root, 'tooling/codemod'), { recursive: true });
  execFileSync('cp', ['-R', here.replace(/\/$/, ''), join(root, 'tooling/codemod/call-records')]);
  execFileSync('cp', [join(here, '../../../packages/contracts/package.json'), join(root, 'packages/contracts/package.json')]);
  execFileSync('ln', ['-s', join(here, '../../../node_modules'), join(root, 'node_modules')]);
  writeFileSync(join(root, '.gitignore'), 'node_modules\n');
  const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8' });
  git('init', '-q');
  git('add', '.');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'mid-port');
  const index = join(root, 'tooling/codemod/call-records/index.mjs');
  execFileSync('node', [index, '--module', 'agents', '--callers-only', '--write', '--json', join(root, '.git/summary.json')], {
    cwd: root,
    stdio: 'pipe',
  });
  const read = (f) => readFileSync(join(root, f), 'utf8');
  return {
    summary: JSON.parse(read('.git/summary.json')),
    own: read('packages/contracts/src/agents-own-procedures.ts'),
    shared: read('packages/contracts/src/agents-call-schemas.ts'),
    caller: read('apps/customer/src/features/agents/agent.ts'),
  };
}

const OWN_WITH_SIGNED = [
  "import { z } from 'zod';",
  '',
  '// Written by tooling/codemod/call-records from the router; edit freely, the codemod only appends.',
  'export const signed = z.string().regex(/^-?\\d+$/);',
  '',
].join('\n');

test('helpers that would close an import cycle through the shared file go beside their record, which moves', () => {
  // svc-bank on main (weed project-state#3755): ops.cardPayFromReconciliation reads `figures`, which reads `signed`. An
  // earlier run left `signed` in bank-ops-procedures, so `figures` went to the shared file importing `signed` from there,
  // and the record there imported `figures` back: one was read before it was declared (samples.mjs: "Cannot access
  // 'figures' before initialization") and the whole bank run failed. svc-pay's deposit-freeze inputs, reading the
  // `userIdSchema` in pay-founder-admin-procedures, were then left by name (weed project-state#3907): `figures` belongs
  // beside `signed`, in the record's own file, which imports nothing back.
  const { summary, own, shared, caller } = cycleRun(
    'call-records-cycle-',
    ["import { z } from 'zod';", 'const signed = z.string().regex(/^-?\\d+$/);', 'const figures = z.object({ v: signed });'],
    {
      'packages/contracts/src/agents-own-procedures.ts': OWN_WITH_SIGNED,
      'packages/contracts/src/agents-call-schemas.ts': "import { z } from 'zod';\n\nexport const other = z.string();\n",
    },
  );
  assert.deepEqual(summary.records.sort(), ['AGENTS_MISC_GET', 'AGENTS_OWN_RECON']);
  assert.deepEqual(summary.hand, []);
  assert.ok(own.indexOf('const figures') > own.indexOf('const signed'), 'figures is declared beside signed, after it');
  assert.doesNotMatch(own, /agents-call-schemas/, 'the record file never imports the file that imports it');
  assert.doesNotMatch(shared, /agents-own-procedures|figures/, 'nor does the shared file take its helper');
  assert.match(caller, /api\.call\(AGENTS_OWN_RECON, /);
  assert.match(caller, /api\.call\(AGENTS_MISC_GET, /);
});

test('a record whose import would close a cycle both ways stays by name, named; one that closes none moves', () => {
  // `figures` reads `signed` from the record file and `other` from the shared file, which already imports the record
  // file: in either file one import closes a cycle.
  const { summary, own, shared, caller } = cycleRun(
    'call-records-cycle2-',
    [
      "import { z } from 'zod';",
      "import { other } from '@intafaced/contracts/agents-call-schemas';",
      'const signed = z.string().regex(/^-?\\d+$/);',
      'const figures = z.object({ v: signed, o: other });',
    ],
    {
      'packages/contracts/src/agents-own-procedures.ts': OWN_WITH_SIGNED,
      'packages/contracts/src/agents-call-schemas.ts': [
        "import { z } from 'zod';",
        "import { signed } from './agents-own-procedures.js';",
        '',
        'export const other = z.object({ s: signed });',
        '',
      ].join('\n'),
    },
  );
  assert.deepEqual(summary.records, ['AGENTS_MISC_GET'], 'the record that closes no cycle moves');
  assert.deepEqual(
    summary.hand.map((h) => [h.call, h.why]),
    [
      [
        'agents own.recon',
        'its record would import agents-call-schemas.ts into agents-own-procedures.ts, which agents-call-schemas.ts already imports: an import cycle',
      ],
    ],
  );
  assert.doesNotMatch(own, /agents-call-schemas|figures/, 'the record file never imports the file that imports it');
  assert.doesNotMatch(shared, /figures/, 'nor does the shared file take its helper');
  assert.match(caller, /api\.query\(["']agents["'], ["']own\.recon["']/, 'its caller stays by name');
  assert.match(caller, /api\.call\(AGENTS_MISC_GET, /);
});

test('the report plans a door service from the commit before its TypeScript was deleted, refuses one in flight, and skips a name no service has', async () => {
  const { howToPlan } = await import('./report.mjs');
  const root = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-how-')));
  for (const d of [
    'crates/svc-agents',
    'services/svc-agents/src',
    'services/svc-ops/src',
    'crates/svc-academy/src/door',
    'crates/svc-ledger/src',
  ])
    mkdirSync(join(root, d), { recursive: true });
  writeFileSync(join(root, 'services/svc-ops/src/router.ts'), '');
  writeFileSync(join(root, 'crates/svc-academy/src/door/calls.rs'), '');
  const deleted = (s) => (s === 'svc-academy' ? 'abc123' : '');
  assert.deepEqual(howToPlan('svc-academy', root, deleted), { door: 'crates/svc-academy', fromRev: 'abc123^' });
  assert.deepEqual(howToPlan('svc-ops', root, deleted), {});
  assert.match(howToPlan('svc-agents', root, deleted).refused, /svc-agents's Rust port is in flight/);
  assert.equal(howToPlan('svc-ledger', root, deleted), undefined, 'a crate with no door and no TypeScript service: nothing to plan');
  assert.equal(howToPlan('svc-merchant', root, deleted), undefined);
});

test('an import read only as a JSX tag or a re-export stays; one nothing reads goes', () => {
  const dir = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-')));
  const file = join(dir, 'a.tsx');
  writeFileSync(
    file,
    [
      "import { Button, Unused } from './ui';",
      "import { Icons } from './icons';",
      "import { kept } from './kept';",
      "import './side-effect';",
      'export const A = () => <Button><Icons.Coin /></Button>;',
      'export { kept };',
      '',
    ].join('\n'),
  );
  pruneImports(file);
  const out = readFileSync(file, 'utf8');
  assert.match(out, /import \{ Button \} from '\.\/ui';/);
  assert.match(out, /import \{ Icons \} from '\.\/icons';/);
  assert.match(out, /import \{ kept \} from '\.\/kept';/);
  assert.match(out, /import '\.\/side-effect';/);
  assert.doesNotMatch(out, /Unused/);
});

test('a re-export no other file imports once the run is written is dropped; one still imported stays', () => {
  const dir = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-')));
  const file = join(dir, 'service.ts');
  writeFileSync(
    file,
    ["import { CAP, LIMIT } from '@intafaced/contracts/x';", 'export const use = () => CAP + LIMIT;', 'export { CAP, LIMIT };', ''].join(
      '\n',
    ),
  );
  pruneReExports(file, new Set(['CAP', 'LIMIT']), (name) => (name === 'LIMIT' ? ['other.ts'] : []));
  const out = readFileSync(file, 'utf8');
  assert.match(out, /export \{ LIMIT \};/);
  assert.doesNotMatch(out, /export \{[^}]*CAP/);
  pruneReExports(file, new Set(['LIMIT']), () => []);
  assert.doesNotMatch(readFileSync(file, 'utf8'), /export \{/);
});

test("an importer counts only when its import resolves to the file: another folder's schemas.ts is not it", () => {
  const dir = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-')));
  mkdirSync(join(dir, 'portal'));
  writeFileSync(join(dir, 'schemas.ts'), 'export const a = 1;\n');
  writeFileSync(join(dir, 'portal/schemas.ts'), 'export const a = 1;\n');
  writeFileSync(join(dir, 'service.ts'), 'export const a = 1;\n');
  writeFileSync(join(dir, 'portal/api.ts'), "import * as p from './schemas';\nexport const x = p.a;\n");
  writeFileSync(join(dir, 'router.ts'), "import { a } from './service.js';\nexport const y = a;\n");
  // Its own `a`, beside another name it imports from the file: not an importer of `a`.
  writeFileSync(join(dir, 'portal/own.ts'), "import { b } from '../schemas';\nexport const a = b;\n");
  assert.equal(importsFile(join(dir, 'portal/api.ts'), join(dir, 'schemas.ts'), 'schemas', 'a'), false);
  assert.equal(importsFile(join(dir, 'portal/api.ts'), join(dir, 'portal/schemas.ts'), 'schemas', 'a'), true);
  assert.equal(importsFile(join(dir, 'portal/api.ts'), join(dir, 'portal/schemas.ts'), 'schemas', 'z'), false);
  assert.equal(importsFile(join(dir, 'router.ts'), join(dir, 'service.ts'), 'service', 'a'), true);
  assert.equal(importsFile(join(dir, 'portal/own.ts'), join(dir, 'schemas.ts'), 'schemas', 'a'), false);
  assert.equal(importsFile(join(dir, 'portal/own.ts'), join(dir, 'schemas.ts'), 'schemas', 'b'), true);
});

test('the scan holds only the parses its sites point into, and an importer check holds none (project-state#3674)', () => {
  // Every app file's parse held for the whole run took it to 3.9 GB on the box, over the builder's 1.5 GB.
  const repo = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-held-')));
  const put = (rel, lines) => {
    mkdirSync(dirname(join(repo, rel)), { recursive: true });
    writeFileSync(join(repo, rel), `${lines.join('\n')}\n`);
  };
  const money = 'apps/customer/src/features/money';
  put(`${money}/contracts.ts`, ["import { z } from 'zod';", "export const bankReads = { 'cards.list': z.array(z.string()) };"]);
  put(`${money}/components.tsx`, [
    "import { bankReads } from './contracts';",
    'export function useBankRead(p, i, e = true) { return bankReads[p]; }',
  ]);
  put(`${money}/Cards.tsx`, [
    "import { useBankRead } from './components';",
    "export const Cards = () => useBankRead('cards.list', {}, open);",
  ]);
  put(`${money}/Plain.tsx`, ['export const Plain = () => 1;']);
  execFileSync('git', ['init', '-q'], { cwd: repo });
  execFileSync('git', ['add', '.'], { cwd: repo });

  const sites = findSites(repo).filter((s) => s.shape === 'useBankRead');
  assert.equal(sites.length, 1);
  const held = cachedFiles();
  assert.ok(held.has(join(repo, `${money}/Cards.tsx`)), 'the file a site is in stays parsed');
  assert.ok(held.has(join(repo, `${money}/contracts.ts`)), "the file the site's schema is read from stays parsed");
  assert.ok(!held.has(join(repo, `${money}/Plain.tsx`)), 'a file that gave no site is let go');
  // A site's node is still the one a later load returns, so its parent can be read.
  assert.ok(load(sites[0].file).parents.has(sites[0].node));

  const importer = join(repo, `${money}/components.tsx`);
  assert.equal(importsFile(importer, join(repo, `${money}/contracts.ts`), 'contracts', 'bankReads'), true);
  assert.ok(!cachedFiles().has(importer), 'an importer is read once and let go');
});

test('a namespace import names each member it reads, so a schema whose last `s.x` reader moved is seen', () => {
  const dir = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-')));
  writeFileSync(join(dir, 'schemas.ts'), 'export const a = 1;\nexport const b = 2;\n');
  const file = join(dir, 'api.ts');
  writeFileSync(file, "import * as s from './schemas';\nexport const f = () => s.a + s.b;\n");
  const before = importedFrom(file);
  writeFileSync(file, "import * as s from './schemas';\nexport const f = () => s.a;\n");
  const after = importedFrom(file);
  assert.equal(before.get('s.b'), join(dir, 'schemas.ts'));
  assert.ok(after.has('s') && after.has('s.a') && !after.has('s.b'));
});

test("a schema's free names leave out property keys, member names and its own parameters", () => {
  const dir = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-')));
  const file = join(dir, 'b.ts');
  writeFileSync(file, 'const s = z.object({ amount: amountString, n: z.number().refine((v) => v > LIMIT) });\n');
  const p = load(file);
  const init = p.program.body[0].declarations[0].init;
  assert.deepEqual([...freeNames(p, init).keys()].sort(), ['LIMIT', 'amountString', 'z']);
});

test('the step scripts load without running', async () => {
  await import('./run.mjs');
  await import('./refusals.mjs');
  await import('./samples.mjs');
});

test("a caller's own check on the answer is found, through its consts, so the call is left for its check to move to `accept`", () => {
  const dir = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-')));
  const file = join(dir, 'c.ts');
  writeFileSync(
    file,
    [
      'const row = z.object({ id: z.string() });',
      'const mine = row.refine((r) => r.id === me);',
      'export const a = api.mutate("notify", "notify.x", {}, z.object({ alert: mine }));',
      'export const b = api.mutate("notify", "notify.y", {}, z.object({ alert: row }));',
      '',
    ].join('\n'),
  );
  const p = load(file);
  const [a, b] = p.program.body.slice(2).map((s) => s.declaration.declarations[0].init.arguments[3]);
  assert.equal(answerChecks(p, a).length, 1);
  assert.match(answerChecks(p, a)[0], /^\.refine\(\) \(.*c\.ts:2\)$/);
  assert.deepEqual(answerChecks(p, b), []);
});

test("a test's API client double gets a call that sends the record to its own query or mutate", async () => {
  const dir = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-')));
  const file = join(dir, 'a.test.ts');
  writeFileSync(file, 'export const api = { query: () => 1, mutate: () => 2 };\nexport const done = { query: 1, mutate: 2, call: 3 };\n');
  assert.equal(doublesIn(file).out.length, 1, 'a double with call already is left');
  const sent = [];
  const api = {
    query: (...a) => (sent.push(['query', ...a]), 'q'),
    mutate: (...a) => (sent.push(['mutate', ...a]), 'm'),
  };
  const method = CALL_METHOD.replace(/^call\(\s*this:[^\n]*\n/, 'call(\n')
    .replace(/: \{ kind[^}]*\}/, '')
    .replace(/\?: unknown/g, '')
    .replace(/,$/, '');
  const double = new Function('api', `return { ...api, ${method} };`)(api);
  const record = { kind: 'query', module: 'notify', path: 'notify.list', output: 'schema' };
  assert.equal(double.call(record, { limit: 1 }, { signal: 's' }), 'q');
  assert.equal(double.call({ ...record, kind: 'mutation' }, { id: 'x' }), 'm');
  assert.deepEqual(sent, [
    ['query', 'notify', 'notify.list', { limit: 1 }, 'schema', { signal: 's' }],
    ['mutate', 'notify', 'notify.list', { id: 'x' }, 'schema', undefined],
  ]);
});

test('a useApi mock with only mutate (or only query) gets a call to it, and the other kind is refused as before', () => {
  const dir = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-')));
  const file = join(dir, 'b.test.tsx');
  writeFileSync(
    file,
    [
      "vi.mock('../session/session', () => ({ useApi: () => ({ mutate: async () => 1 }) }));",
      "vi.mock('./reads', () => ({ useApi: () => ({ query: async () => 2 }) }));",
      'const hook = { mutate: () => 3 };',
      '',
    ].join('\n'),
  );
  assert.equal(doublesIn(file).out.length, 2, "an object with mutate that isn't a useApi mock is left");
  // Such a test reaches its component by `await import('./Room')`, with no extension, a .tsx file.
  writeFileSync(join(dir, 'Room.tsx'), 'export const Room = 1;\n');
  assert.equal(resolveRelative(file, './Room'), join(dir, 'Room.tsx'));
  const strip = (m) =>
    m
      .replace(/^call\(\s*this:[^\n]*\n/, 'call(\n')
      .replace(/: \{ kind[^}]*\}/, '')
      .replace(/\?: unknown/g, '')
      .replace(/,$/, '');
  const sent = [];
  const writes = new Function('m', `return { mutate: (...a) => (m.push(a), 'm'), ${strip(callMethodFor(['mutate']))} };`)(sent);
  const record = { kind: 'mutation', module: 'quant', path: 'preview.act', output: 'schema' };
  assert.equal(writes.call(record, { room: 'editor' }), 'm');
  assert.deepEqual(sent, [['quant', 'preview.act', { room: 'editor' }, 'schema', undefined]]);
  assert.throws(() => writes.call({ ...record, kind: 'query' }), /no query/);
  const reads = new Function(`return { query: () => 'q', ${strip(callMethodFor(['query']))} };`)();
  assert.equal(reads.call({ ...record, kind: 'query' }), 'q');
  assert.throws(() => reads.call(record), /no mutate/);
});

test("a call kept on its caller's own schema (callAs) is a record call, so the doubles reaching it get a call", () => {
  // svc-identity's run (part 9): language-sync.ts and view-sync.ts were left as `callAs(options.api(), RECORD, ...)`, the
  // doubles step saw no record caller, and their tests' doubles failed on `api.call is not a function`.
  assert.ok(callsByRecord('const r = await callAs(options.api(), IDENTITY_PREFERENCES_GET, { namespace }, displaySchema);'));
  assert.ok(callsByRecord('return callAs(api, IDENTITY_LIST_ORGS, undefined, orgsOut, { signal });'));
  assert.ok(callsByRecord('return api.call(NOTIFY_ALERTS, { limit: 100 });'));
  // callAs's own declaration and a call by name are not.
  assert.ok(!callsByRecord('export async function callAs<R extends AppProcedure, T>(\n  api: Pick<ApiClient, "call">,\n  record: R,'));
  assert.ok(!callsByRecord("api.query('identity', 'preferences.get', input, schema)"));
});

test("a schema the caller's own function builds is an answer check, so its call stays", () => {
  const dir = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-')));
  const file = join(dir, 'f.ts');
  writeFileSync(
    file,
    "import { z } from 'zod';\nexport function mine(id: string) { return z.object({ id: z.literal(id) }); }\nexport const a = mine('u1');\nexport const b = z.object({ id: z.string() });\n",
  );
  const p = load(file);
  const init = (name) => p.program.body.find((s) => s.declaration?.declarations?.[0]?.id.name === name).declaration.declarations[0].init;
  assert.match(answerChecks(p, init('a'))[0], /^mine\(\) builds the schema/);
  assert.deepEqual(answerChecks(p, init('b')), []);
});

test("a page builder imported from contracts is the routers' schema, not the caller's own function", () => {
  const dir = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-')));
  const file = join(dir, 'f.ts');
  writeFileSync(
    file,
    "import { z } from 'zod';\nimport { payPageSchema } from '@intafaced/contracts/pay-merchant-reads';\nconst row = z.object({ id: z.string() });\nexport const a = payPageSchema(row);\nexport const b = payPageSchema(row.refine(Boolean));\n",
  );
  const p = load(file);
  const init = (name) => p.program.body.find((s) => s.declaration?.declarations?.[0]?.id.name === name).declaration.declarations[0].init;
  assert.deepEqual(answerChecks(p, init('a')), []);
  assert.match(answerChecks(p, init('b'))[0], /^\.refine\(\)/);
});

test('a useBankRead, payCall and founderEdgeCall call each moves to its record form, its other arguments kept', () => {
  const repo = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-')));
  const put = (path, lines) => {
    mkdirSync(join(repo, dirname(path)), { recursive: true });
    writeFileSync(join(repo, path), `${lines.join('\n')}\n`);
  };
  const money = 'apps/customer/src/features/money';
  put(`${money}/contracts-cards.ts`, ["import { z } from 'zod';", "export const cardsReads = { 'cards.list': z.array(z.string()) };"]);
  put(`${money}/contracts.ts`, ["import { cardsReads } from './contracts-cards';", 'export const bankReads = { ...cardsReads } as const;']);
  put(`${money}/components.tsx`, [
    "import { bankReads } from './contracts';",
    'export function useBankRead(p, i, e = true) { return bankReads[p]; }',
  ]);
  put(`${money}/Cards.tsx`, [
    "import { useBankRead } from './components';",
    "export const Cards = () => useBankRead('cards.list', { limit: 5 }, open);",
  ]);
  put('apps/admin/src/lib/pay.ts', [
    "import { payCall, parseWith } from '@/lib/merchants/pay-call';",
    "import { founderEdgeCall } from '@/lib/founder-session';",
    "export const a = payCall(ctx, 'payHalts.history', 'GET', { limit: 5 }, parseWith(historySchema));",
    "export const b = payCall(ctx, 'recipients.list', 'GET', {}, readRows, 'identity');",
    "export const c = founderEdgeCall(config, 'identity', 'recipients.add', 'POST', input, undefined, signIn);",
    // The past miss (admin's staffTestStatus): its own .safeParse() reads an answer it can't read as "not staff".
    "export const d = async () => staffSchema.safeParse(await founderEdgeCall(config, 'identity', 'staffTestStatus', 'GET', {}, token));",
  ]);
  execFileSync('git', ['init', '-q'], { cwd: repo });
  execFileSync('git', ['add', '.'], { cwd: repo });

  const sites = findSites(repo).filter((s) => s.shape !== 'keyed-schema');
  const of = (shape, path) => sites.find((s) => s.shape === shape && s.path === path);
  for (const s of sites) assert.equal(s.problem, undefined, `${s.shape} ${s.path}: ${s.problem}`);
  assert.deepEqual(
    sites.map((s) => [s.shape, s.module, s.path, s.kind]).sort(),
    [
      ['founderEdgeCall', 'identity', 'recipients.add', 'mutation'],
      ['founderEdgeCall', 'identity', 'staffTestStatus', 'query'],
      ['payCall', 'identity', 'recipients.list', 'query'],
      ['payCall', 'pay', 'payHalts.history', 'query'],
      ['useBankRead', 'bank', 'cards.list', 'query'],
    ].sort(),
  );
  assert.match(text(of('useBankRead', 'cards.list').schema.p, of('useBankRead', 'cards.list').schema.node), /^z\.array/);

  const moved = (s, name, takesNone) => {
    const changes = new Changes();
    rewriteSite(changes, s, name, '@intafaced/contracts/x', takesNone);
    const f = changes.of(s.file);
    return { code: applyEdits(load(s.file).src, f.edits), imports: [...f.imports] };
  };
  const card = moved(of('useBankRead', 'cards.list'), 'BANK_CARDS_LIST');
  assert.match(card.code, /= \(\) => useBankRecord\(BANK_CARDS_LIST, \{ limit: 5 \}, open\);$/m);
  assert.deepEqual(
    card.imports.map(([spec, names]) => [spec, [...names]]),
    [
      ['./components', ['useBankRecord']],
      ['@intafaced/contracts/x', ['BANK_CARDS_LIST']],
    ],
  );
  assert.match(
    moved(of('payCall', 'payHalts.history'), 'PAY_HALTS_HISTORY').code,
    /= payRecordCall\(ctx, PAY_HALTS_HISTORY, \{ limit: 5 \}\);$/m,
  );
  assert.match(
    moved(of('payCall', 'recipients.list'), 'IDENTITY_RECIPIENTS_LIST', true).code,
    /= payRecordRead\(ctx, IDENTITY_RECIPIENTS_LIST, undefined, readRows\);$/m,
  );
  assert.match(
    moved(of('founderEdgeCall', 'recipients.add'), 'IDENTITY_RECIPIENTS_ADD').code,
    /= founderEdgeRecordCall\(config, IDENTITY_RECIPIENTS_ADD, input, undefined, signIn\);$/m,
  );
  // Read softly, it moves to the read that hands its own parse `undefined` for an answer the record refuses, never a 502.
  const soft = moved(of('founderEdgeCall', 'staffTestStatus'), 'IDENTITY_STAFF_TEST_STATUS');
  assert.match(soft.code, /staffSchema\.safeParse\(await founderEdgeRecordRead\(config, IDENTITY_STAFF_TEST_STATUS, \{\}, token\)\);$/m);
  assert.deepEqual([...new Map(soft.imports).get('@/lib/founder-session')], ['founderEdgeRecordRead']);
});

test("the Business API's calls, named by their call alone, are svc-pay's and move to its record form; a near shape stays", () => {
  const repo = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-')));
  const put = (path, lines) => {
    mkdirSync(join(repo, dirname(path)), { recursive: true });
    writeFileSync(join(repo, path), `${lines.join('\n')}\n`);
  };
  const pay = 'apps/customer/src/features/pay';
  put(`${pay}/pay-api.ts`, ['export function createBusinessPayApi() { return {}; }', 'export type BusinessPayApi = {};']);
  put(`${pay}/Room.tsx`, [
    "import { createBusinessPayApi, type BusinessPayApi } from './pay-api';",
    'export function Balance({ pay }: { pay: BusinessPayApi }) {',
    "  return pay.query('merchant.balances', { merchantId }, balanceSchema, signal);",
    '}',
    'export function Capture() {',
    '  const pay = useMemo(() => createBusinessPayApi(api, userId, authority), [api]);',
    "  return pay.mutate('payment.capture', { paymentId }, paymentSchema, 'pay:write', `payment:${paymentId}`, 'captured');",
    '}',
    // Near: a call that names its service first, and a query on something that is not the Business API.
    "export const named = (api) => api.query('pay', 'merchant.me', undefined, meSchema);",
    "export const other = (portal: PortalApi) => portal.query('merchant.listLinks', { merchantId }, linksSchema, signal);",
  ]);
  execFileSync('git', ['init', '-q'], { cwd: repo });
  execFileSync('git', ['add', '.'], { cwd: repo });

  const sites = findSites(repo).filter((s) => s.shape !== 'keyed-schema');
  assert.deepEqual(
    sites.map((s) => [s.shape, s.module, s.path, s.kind]).sort(),
    [
      ['payMutate', 'pay', 'payment.capture', 'mutation'],
      ['payQuery', 'pay', 'merchant.balances', 'query'],
      ['query', 'merchant.listLinks', undefined, 'query'],
      ['query', 'pay', 'merchant.me', 'query'],
    ].sort(),
  );
  const of = (path) => sites.find((s) => s.path === path);
  for (const path of ['merchant.balances', 'payment.capture']) assert.equal(of(path).problem, undefined);
  assert.equal(text(load(of('merchant.balances').file), schemaArgOf(of('merchant.balances'))), 'balanceSchema');
  const moved = (s, name) => {
    const changes = new Changes();
    rewriteSite(changes, s, name, '@intafaced/contracts/x');
    return applyEdits(load(s.file).src, changes.of(s.file).edits);
  };
  assert.match(
    moved(of('merchant.balances'), 'PAY_MERCHANT_BALANCES'),
    /return pay\.queryRecord\(PAY_MERCHANT_BALANCES, \{ merchantId \}, signal\);$/m,
  );
  assert.match(
    moved(of('payment.capture'), 'PAY_PAYMENT_CAPTURE'),
    /return pay\.mutateRecord\(PAY_PAYMENT_CAPTURE, \{ paymentId \}, 'pay:write', `payment:\$\{paymentId\}`, 'captured'\);$/m,
  );
});

test("the portal's tools and validatedMutation, each caller naming its call alone, move one by one to the record form beside them; near shapes stay", async () => {
  const { toolFormsIn } = await import('./tool-forms.mjs');
  const repo = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-')));
  const put = (path, lines) => {
    mkdirSync(join(repo, dirname(path)), { recursive: true });
    writeFileSync(join(repo, path), `${lines.join('\n')}\n`);
  };
  const portal = 'apps/customer/src/features/pay/portal';
  put(`${portal}/api-tools.ts`, [
    'export function portalTools(api, userId) {',
    "  async function query(procedure: string, input, schema, signal) { return api.query('pay', procedure, input, schema, { signal }); }",
    '  return { userId, query };',
    '}',
    'export type PortalTools = ReturnType<typeof portalTools>;',
  ]);
  put(`${portal}/settings/b-client.ts`, ['export type SettingsBTools = {};']);
  put('apps/customer/src/features/pay/BusinessPay.tsx', ['export async function validatedMutation() {}']);
  put(`${portal}/money/api.ts`, [
    "import type { PortalTools } from '../api-tools';",
    'export const moneyApi = ({ query, mutate, list }: PortalTools) => ({',
    "  balances: (merchantId: string, signal?: AbortSignal) => query('merchant.balances', { merchantId }, balanceSchema, signal),",
    "  hold: (id: string) => mutate('merchant.payoutDestinations.cancelHold', { id }, holdSchema),",
    "  rows: (cursor: string, signal?: AbortSignal) => list('settlement.lines', lineSchema, { cursor }, signal),",
    "  again: () => query('merchant.me', undefined, meSchema),",
    // Near: a template, and a tool kept by name in this function (its record form is added beside it).
    '  tpl: (a: string) => mutate(`subscription.${a}`, {}, s),',
    '});',
  ]);
  put(`${portal}/settings/developers/client.ts`, [
    "import type { SettingsBTools } from '../b-client';",
    'export const developersApi = ({ identityMutate }: SettingsBTools) => ({',
    "  rotate: (keyId: string) => identityMutate('rotateSigningSecret', { keyId }, rotatedSchema),",
    '});',
  ]);
  put(`${portal}/near.ts`, [
    "import type { PortalTools } from './api-tools';",
    // Near: a renamed tool, a tool reached as a member, and a bare query that is no tool.
    "export const a = ({ query: q }: PortalTools) => q('merchant.x', {}, s);",
    "export const b = (tools: PortalTools) => tools.query('merchant.y', {}, s);",
    "export const c = (query) => query('merchant.z', {}, s);",
  ]);
  put('apps/customer/src/features/pay/Room.tsx', [
    "import { validatedMutation } from './BusinessPay';",
    "export const go = (pay) => validatedMutation(pay, 'payment.create', input, inputSchema, paymentSchema, 'pay:write', 'create');",
  ]);
  execFileSync('git', ['init', '-q'], { cwd: repo });
  execFileSync('git', ['add', '.'], { cwd: repo });

  const sites = findSites(repo).filter((s) => String(s.shape).startsWith('tool:'));
  assert.deepEqual(
    sites.map((s) => [s.shape, s.module, s.path, s.kind, s.problem ?? null]).sort(),
    [
      ['tool:identityMutate', 'identity', 'rotateSigningSecret', 'mutation', null],
      ['tool:list', 'pay', 'settlement.lines', 'query', null],
      ['tool:mutate', 'pay', 'merchant.payoutDestinations.cancelHold', 'mutation', null],
      ['tool:mutate', 'pay', undefined, 'mutation', "mutate's call named by a template"],
      ['tool:query', 'pay', 'merchant.balances', 'query', null],
      ['tool:query', 'pay', 'merchant.me', 'query', null],
      ['tool:validatedMutation', 'pay', 'payment.create', 'mutation', null],
    ].sort(),
  );
  const of = (path) => sites.find((s) => s.path === path);
  // The answer schema goes with the call; a list's item schema is one row, so no answer is retyped from it.
  assert.equal(text(load(of('merchant.balances').file), schemaArgOf(of('merchant.balances'))), 'balanceSchema');
  assert.equal(schemaArgOf(of('settlement.lines')), undefined);

  const changes = new Changes();
  const money = of('merchant.balances').file;
  for (const [path, name] of [
    ['merchant.balances', 'PAY_MERCHANT_BALANCES'],
    ['merchant.payoutDestinations.cancelHold', 'PAY_HOLD'],
    ['settlement.lines', 'PAY_SETTLEMENT_LINES'],
    ['merchant.me', 'PAY_MERCHANT_ME'],
  ])
    rewriteSite(changes, of(path), name, '@intafaced/contracts/x', path === 'merchant.me');
  rewriteSite(changes, of('rotateSigningSecret'), 'IDENTITY_ROTATE', '@intafaced/contracts/y');
  rewriteSite(changes, of('payment.create'), 'PAY_PAYMENT_CREATE', '@intafaced/contracts/x');
  toolFormsIn(changes);
  const out = applyEdits(load(money).src, changes.of(money).edits);
  // query moved whole and goes from the parameter; mutate keeps its template caller, so it stays beside its record form.
  assert.match(out, /^export const moneyApi = \(\{ mutate, queryRecord, mutateRecord, listRecord \}: PortalTools\) => \(\{$/m);
  assert.match(out, /queryRecord\(PAY_MERCHANT_BALANCES, \{ merchantId \}, signal\)/);
  assert.match(out, /mutateRecord\(PAY_HOLD, \{ id \}\)/);
  assert.match(out, /listRecord\(PAY_SETTLEMENT_LINES, \{ cursor \}, signal\)/);
  assert.match(out, /again: \(\) => queryRecord\(PAY_MERCHANT_ME, undefined\)/);
  const dev = of('rotateSigningSecret').file;
  assert.match(
    applyEdits(load(dev).src, changes.of(dev).edits),
    /\(\{ identityMutateRecord \}: SettingsBTools\)[\s\S]*identityMutateRecord\(IDENTITY_ROTATE, \{ keyId \}\)/,
  );
  const room = of('payment.create').file;
  assert.match(
    applyEdits(load(room).src, changes.of(room).edits),
    /validatedRecordMutation\(pay, PAY_PAYMENT_CREATE, input, inputSchema, 'pay:write', 'create'\)/,
  );
  assert.ok(
    [...changes.of(room).imports.entries()].some(([spec, names]) => spec === './BusinessPay' && names.has('validatedRecordMutation')),
  );

  // The tool's own sender is named as kept for its callers, a reason of its own.
  const sender = findSites(repo).find((s) => s.file.endsWith('api-tools.ts'));
  assert.match(sender.problem, /its tool query has a record form its callers move to one by one, and stays while a caller is left/);
  const { reasonOf } = await import('./report.mjs');
  assert.equal(reasonOf(sender.problem), 'tool kept while a caller is left (each caller named under its own reason)');
});

test('a portal caller whose schema only refines the answer keeps it in queryRecordAs/listRecordAs; a built or changing schema, or the settings tools, stay', async () => {
  const { toolFormsIn } = await import('./tool-forms.mjs');
  const repo = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-')));
  const put = (path, lines) => {
    mkdirSync(join(repo, dirname(path)), { recursive: true });
    writeFileSync(join(repo, path), `${lines.join('\n')}\n`);
  };
  const portal = 'apps/customer/src/features/pay/portal';
  put(`${portal}/api-tools.ts`, [
    'export function portalTools(api, userId) { return { userId }; }',
    'export type PortalTools = ReturnType<typeof portalTools>;',
  ]);
  put(`${portal}/settings/b-client.ts`, ['export type SettingsBTools = {};']);
  // The very calls the weed found in payments/api.ts: a row tied to the merchant asked for, by .refine().
  put(`${portal}/payments/api.ts`, [
    "import type { PortalTools } from '../api-tools';",
    'export const paymentsApi = ({ query, mutate, list }: PortalTools) => ({',
    "  one: (merchantId: string, id: string, signal?: AbortSignal) => query('subscription.get', { subscriptionId: id }, subscriptionSchema.refine((row) => row.merchantId === merchantId), signal),",
    "  page: (merchantId: string, signal?: AbortSignal) => list('subscription.list', subscriptionSchema.refine((row) => row.merchantId === merchantId), { merchantId }, signal),",
    "  built: (merchantId: string) => query('merchant.x', {}, tolerantPage(rowSchema)),",
    "  changed: () => query('merchant.y', {}, rowSchema.transform((r) => r.id)),",
    "  stop: (id: string) => mutate('subscription.cancel', { id }, s),",
    '});',
  ]);
  put(`${portal}/settings/reports/client.ts`, [
    "import type { SettingsBTools } from '../b-client';",
    "export const reportsApi = ({ query }: SettingsBTools) => ({ r: (m: string) => query('reports.get', {}, rowSchema.refine((x) => x.m === m)) });",
  ]);
  execFileSync('git', ['init', '-q'], { cwd: repo });
  execFileSync('git', ['add', '.'], { cwd: repo });
  const sites = findSites(repo).filter((s) => String(s.shape).startsWith('tool:'));
  const of = (path) => sites.find((s) => s.path === path);
  const checksOf = (s) => {
    const p = load(s.file);
    return answerChecks(p, s.node.arguments[s.tool.schema ?? s.tool.item]);
  };
  assert.equal(checkedToolCall(of('subscription.get'), checksOf(of('subscription.get'))), true);
  assert.equal(checkedToolCall(of('subscription.list'), checksOf(of('subscription.list'))), true);
  assert.match(checksOf(of('merchant.x'))[0], /^tolerantPage\(\) builds the schema/);
  assert.equal(checkedToolCall(of('merchant.x'), checksOf(of('merchant.x'))), false);
  assert.equal(checkedToolCall(of('merchant.y'), checksOf(of('merchant.y'))), false);
  assert.equal(checkedToolCall(of('reports.get'), checksOf(of('reports.get'))), false);

  const changes = new Changes();
  for (const [path, name] of [
    ['subscription.get', 'PAY_SUBSCRIPTION_GET'],
    ['subscription.list', 'PAY_SUBSCRIPTION_LIST'],
    ['subscription.cancel', 'PAY_SUBSCRIPTION_CANCEL'],
  ]) {
    const s = of(path);
    if (path !== 'subscription.cancel') s.checked = text(load(s.file), s.node.arguments[s.tool.schema ?? s.tool.item]);
    rewriteSite(changes, s, name, '@intafaced/contracts/x');
  }
  toolFormsIn(changes);
  const file = of('subscription.get').file;
  const out = applyEdits(load(file).src, changes.of(file).edits);
  assert.match(out, /^export const paymentsApi = \(\{ query, queryRecordAs, listRecordAs, mutateRecord \}: PortalTools\) => \(\{$/m);
  assert.match(
    out,
    /queryRecordAs\(PAY_SUBSCRIPTION_GET, \{ subscriptionId: id \}, subscriptionSchema\.refine\(\(row\) => row\.merchantId === merchantId\), signal\)/,
  );
  assert.match(
    out,
    /listRecordAs\(PAY_SUBSCRIPTION_LIST, \{ merchantId \}, subscriptionSchema\.refine\(\(row\) => row\.merchantId === merchantId\), signal\)/,
  );
  assert.match(out, /mutateRecord\(PAY_SUBSCRIPTION_CANCEL, \{ id \}\)/);
});

test('a name imported from a contracts subpath is read from that file, though another contracts file exports the name too', () => {
  const repo = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-')));
  const put = (path, lines) => {
    mkdirSync(join(repo, dirname(path)), { recursive: true });
    writeFileSync(join(repo, path), `${lines.join('\n')}\n`);
  };
  // asset-id sorts first and exports a looser assetIdSchema under the same name (svc-pay's merchant.balances).
  put('packages/contracts/src/asset-id.ts', ["import { z } from 'zod';", 'export const assetIdSchema = z.string().brand();']);
  put('packages/contracts/src/pay-call-schemas.ts', [
    "import { z } from 'zod';",
    "import { assetIdSchema as branded } from './asset-id.js';",
    'export const assetIdSchema = z.string().min(1).max(16);',
  ]);
  put('svc/router.ts', [
    "import { z } from 'zod';",
    "import { assetIdSchema } from '@intafaced/contracts/pay-call-schemas';",
    "import { assetIdSchema as root } from '@intafaced/contracts';",
    'const a = z.object({ assetId: assetIdSchema });',
  ]);
  const p = load(join(repo, 'svc/router.ts'));
  const c = closureOf(repo, [{ p, node: p.program.body[3].declarations[0].init, where: 'r' }]);
  assert.deepEqual(c.problems, []);
  assert.equal(c.fromContracts.get('assetIdSchema').file, join(repo, 'packages/contracts/src/pay-call-schemas.ts'));
});

test('a Business API test double gets the record form of each method it has; an API client double does not', async () => {
  const { businessDoubleEdits } = await import('./pay-business.mjs');
  const dir = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-')));
  const file = join(dir, 'a.test.ts');
  writeFileSync(
    file,
    [
      'const pay = { authority, query } as unknown as BusinessPayApi;',
      'const both = { query, mutate, queryRecord } as unknown as BusinessPayApi;',
      'const api = { query, mutate } as unknown as ApiClient;',
      '',
    ].join('\n'),
  );
  const p = load(file);
  const out = applyEdits(p.src, businessDoubleEdits(p));
  assert.match(out.split('\n')[0], /, query, queryRecord\( ?this: \{ query: .*\[record\.path, input, record\.output,/);
  assert.doesNotMatch(out.split('\n')[0], /mutateRecord/);
  assert.match(out.split('\n')[1], /, queryRecord, mutateRecord\(/);
  assert.equal(out.split('\n')[2], 'const api = { query, mutate } as unknown as ApiClient;');
});

test('the report sorts each hand reason into the kind one script change or one decision closes', async () => {
  const { reasonOf } = await import('./report.mjs');
  assert.equal(
    reasonOf('its own schema checks the answer, mine() builds the schema (a.ts:3): move it'),
    "schema built by the caller's own function",
  );
  assert.equal(
    reasonOf('its own schema checks the answer, .refine() (a.ts:3): move it'),
    'caller schema checks the answer (.refine and the like)',
  );
  assert.equal(reasonOf('identity.x: no accepted input found; write its samples by hand'), 'no sample inputs');
  assert.equal(
    reasonOf('crates/svc-agents serves coach.runSession to its own middleware Pre::CoachRun, which a record cannot name'),
    'door access a record cannot name (Pre::CoachRun, Settle, ...)',
  );
  assert.equal(
    reasonOf("its `action` sends one input value to 3 records: each one's input type can't be kept"),
    'one input sent to each of a closed set of calls',
  );
  assert.equal(
    reasonOf("helper amountString clashes with another amountString in this record file and its sub-area's"),
    'helper name clash (in its record file and its sub-area file)',
  );
  assert.equal(
    reasonOf("r: s comes from @intafaced/cyc, which depends on @intafaced/contracts, so contracts can't import it"),
    'schema from a package that depends on contracts (it stays)',
  );
  assert.equal(
    reasonOf('r: s comes from @intafaced/money-math, which contracts does not depend on'),
    'answer or input schema from another package or generic',
  );
  assert.equal(
    reasonOf(
      "svc/a.ts#needsApproval: reads process.env, so its schema changes with the service's settings: a record takes one schema; write it with the setting's field optional and refuse in the handler",
    ),
    "schema picked by the service's settings (one record: field optional, handler refuses)",
  );
  assert.equal(reasonOf('something new'), 'other');
});

test('the report names what the export refused, construct by construct, as the run left it', async () => {
  const { reasonOf } = await import('./report.mjs');
  // The run's own words for svc-pay's and svc-ops' refusals, as run.mjs left them.
  const refine =
    "its record can't be exported as the router writes it: pay.payment.refund.input cannot be exported without losing meaning: input.refundId (.refine/.superRefine (a TypeScript predicate the export drops))";
  const both =
    "its record can't be exported as the router writes it: ops.x.output cannot be exported without losing meaning: ops.x.output (.refine/.superRefine (a TypeScript predicate the export drops)); ops.x.output.id (transform (a value computed in TypeScript))";
  const regex =
    "its record can't be exported as the router writes it: ops.i.output cannot be exported without losing meaning: ops.i.output.s|1 (regex /^(?!pending$)[a-z]$/ uses lookaround or backreferences (not in Rust regex))";
  assert.equal(reasonOf(refine), "record can't be exported as written: .refine");
  assert.equal(reasonOf(both), "record can't be exported as written: .refine + transform");
  assert.equal(reasonOf(regex), "record can't be exported as written: regex lookaround");
});

test('the deep report counts what each service run moved, never what its plan would rewrite, and puts the checkout back after each', async () => {
  const { deep } = await import('./report.mjs');
  // svc-ops: the plan rewrote 20 calls, and the run moved none (each record refused by the export).
  const why =
    "its record can't be exported as the router writes it: ops.a.output cannot be exported without losing meaning: ops.a.output (.refine/.superRefine (a TypeScript predicate the export drops))";
  const rows = [
    { service: 'svc-ops', sites: 30, planned: 20, left: { other: 1 } },
    { service: 'svc-trade', sites: 36, planned: 25, left: {} },
    { service: 'svc-none', sites: 0, planned: 0, left: {} },
  ];
  const ran = [];
  let restored = 0;
  const runOne = (row) => {
    ran.push(row.service);
    if (row.service === 'svc-trade') throw new Error('build failed');
    return { records: 0, rewritten: 0, hand: Array.from({ length: 20 }, () => ({ why })) };
  };
  assert.throws(
    () =>
      deep(
        rows,
        runOne,
        () => ({ typeErrors: 0 }),
        () => restored++,
      ),
    /build failed/,
  );
  assert.deepEqual(ran, ['svc-ops', 'svc-trade'], 'a service with nothing planned is not run');
  assert.equal(restored, 2, 'the checkout is put back after every run, a failed one too');
  assert.equal(rows[0].wouldMove, 0);
  assert.deepEqual(rows[0].left, { "record can't be exported as written: .refine": 20 });
  const errored = [{ service: 'svc-pay', sites: 67, planned: 6, left: { other: 2 } }];
  deep(
    errored,
    () => ({ error: 'records still refused' }),
    () => ({}),
    () => {},
  );
  assert.equal(errored[0].wouldMove, 0, 'a run that fails moves nothing');
  assert.equal(errored[0].runError, 'records still refused');
});

test('the router reader follows a builder member, an imported builder and both branches of a switch, and names a path two branches define', async () => {
  const { procedures } = await import('./router.mjs');
  const dir = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-svc-')));
  const { mkdirSync } = await import('node:fs');
  mkdirSync(join(dir, 'src'));
  writeFileSync(
    join(dir, 'src/parts.ts'),
    [
      'export function partRoutes() { return { customer: { one: p.input(a).query(h) } }; }',
      'export function liveRouter() { return router({ shared: p.query(h), live: p.query(h) }); }',
      'export function standIn() { return router({ shared: p.query(h2) }); }',
      '',
    ].join('\n'),
  );
  writeFileSync(
    join(dir, 'src/router.ts'),
    [
      "import { partRoutes, liveRouter, standIn } from './parts.js';",
      'export function createSvcRouter(flag: boolean) {',
      '  const part = partRoutes();',
      '  return router({ ...part.customer, flagged: flag ? liveRouter() : standIn() });',
      '}',
      '',
    ].join('\n'),
  );
  const { procedures: found, unread } = procedures(dir);
  assert.deepEqual([...found.keys()].sort(), ['flagged.live', 'one']);
  assert.deepEqual(
    unread.map((u) => `${u.path}: ${u.why}`),
    ['flagged.shared: two procedures under one path (a switch router)'],
  );
});

test('the router reader follows a re-exported factory and a factory parameter to the router its call passes, and still names a parameter no call binds', async () => {
  const { procedures } = await import('./router.mjs');
  const dir = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-svc-')));
  mkdirSync(join(dir, 'src/parts'), { recursive: true });
  writeFileSync(
    join(dir, 'src/parts/router.ts'),
    [
      'export function createPartRouter() { return router({ preview: p.query(h) }); }',
      'export function createSubRouter() { return router({ mine: p.query(h) }); }',
      '',
    ].join('\n'),
  );
  writeFileSync(join(dir, 'src/parts/index.ts'), "export { createPartRouter } from './router.js';\nexport * from './router.js';\n");
  writeFileSync(
    join(dir, 'src/account.ts'),
    [
      'export function createAccountRouter(deps: unknown, sub: unknown) {',
      '  return router({ sub, own: p.query(h) });',
      '}',
      'export function createLoneRouter(sub: unknown) { return router({ sub }); }',
      '',
    ].join('\n'),
  );
  writeFileSync(
    join(dir, 'src/router.ts'),
    [
      "import { createPartRouter, createSubRouter } from './parts/index.js';",
      "import { createAccountRouter, createLoneRouter } from './account.js';",
      'export function createSvcRouter(deps: unknown, given: unknown) {',
      '  return router({',
      '    part: createPartRouter(),',
      '    account: createAccountRouter(deps, createSubRouter()),',
      '    lone: createLoneRouter(given),',
      '  });',
      '}',
      '',
    ].join('\n'),
  );
  const { procedures: found, unread } = procedures(dir);
  assert.deepEqual([...found.keys()].sort(), ['account.own', 'account.sub.mine', 'part.preview']);
  // `given` is the root's own parameter: nothing passes it, so the part stays, named.
  assert.deepEqual(
    unread.map((u) => `${u.path}: ${u.why}`),
    ['lone.sub.*: name given not followed (param)'],
  );
  const { reasonOf } = await import('./report.mjs');
  assert.equal(
    reasonOf('pay founderAdmin.changes.submit: two procedures under one path (a switch router)'),
    'two procedures under one path (a switch router)',
  );
});

test('an ops-desk read beside readOf is a site the codemod moves to ...readOf(RECORD)', async () => {
  const { deskReadSite } = await import('./sites.mjs');
  const dir = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-')));
  const file = join(dir, 'catalog.ts');
  writeFileSync(
    file,
    [
      'export const readOf = (r: { module: string; path: string }) => ({ module: r.module, procedure: r.path });',
      "export const a = { id: 'bank.health', module: 'bank', procedure: 'health', shape: 'record' };",
      "export const b = { id: 'x', procedure: 'health' };",
      '',
    ].join('\n'),
  );
  const found = deskReadSite(load(file));
  assert.deepEqual(
    found.map((s) => `${s.module} ${s.path} ${s.kind}`),
    ['bank health query'],
  );
  // `module` and `procedure` with no `readOf` and no `ReadSpec` in reach: not a desk read.
  const bare = join(dir, 'bare.ts');
  writeFileSync(bare, "export const d = { module: 'bank', procedure: 'health' };\n");
  assert.deepEqual(deskReadSite(load(bare)), []);
  // `ReadSpec` imported, `readOf` not: a desk read that imports `readOf` from its home.
  const typed = join(dir, 'typed.ts');
  writeFileSync(
    typed,
    "import type { ReadSpec } from '@/lib/ops-desk';\nexport const e: ReadSpec = { module: 'bank', procedure: 'health' };\n",
  );
  assert.deepEqual(
    deskReadSite(load(typed)).map((s) => s.helperFrom),
    ['@/lib/desk-read'],
  );
  // An operator tool beside `toolOf`: its kind is its own, and `edgeModule` and `kind` are what the record replaces.
  const tools = join(dir, 'tools.ts');
  writeFileSync(
    tools,
    [
      'export const toolOf = (r: { module: string; path: string; kind: string }) => ({ edgeModule: r.module, procedure: r.path, kind: r.kind });',
      "export const t = { id: 'pay.set', edgeModule: 'pay', procedure: 'merchantState.set', kind: 'mutation', scope: 'admin:write' };",
      '',
    ].join('\n'),
  );
  assert.deepEqual(
    deskReadSite(load(tools)).map((s) => `${s.module} ${s.path} ${s.kind} ${s.helper} ${s.drop.map((d) => d.key.name).join('+')}`),
    ['pay merchantState.set mutation toolOf edgeModule+kind'],
  );
});

test('a table its own founderCall sends by `spec.procedure` is a site, the whole table or none of it', async () => {
  const { opsEntrySites } = await import('./sites.mjs');
  const dir = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-')));
  const write = (name, lines) => {
    const file = join(dir, name);
    writeFileSync(file, [...lines, ''].join('\n'));
    return load(file);
  };
  const head = [
    "import { founderCall } from '@/lib/desk';",
    "const OPS = { hide: { procedure: 'ops.hide' }, show: { procedure: 'ops.show' } } as const;",
  ];
  const send =
    "export const act = (ctx: never, op: 'hide' | 'show', i: unknown) => { const spec = OPS[op]; return founderCall(ctx, 'quant', spec.procedure, 'POST', i, (r) => r); };";
  assert.deepEqual(
    opsEntrySites(write('sent.ts', [...head, send])).map((s) => `${s.module} ${s.path} ${s.kind} ${s.problem ?? 'ok'}`),
    ['quant ops.hide mutation ok', 'quant ops.show mutation ok'],
  );
  // Read anywhere else, the entry's name must stay: the table stays as it is, named.
  const leaked = opsEntrySites(write('leaked.ts', [...head, send, 'export const name = OPS.hide.procedure;']));
  assert.ok(leaked.every((s) => /read by more than its founderCall/.test(s.problem)));
  const whole = opsEntrySites(write('whole.ts', [...head, send, 'export const all = OPS;']));
  assert.ok(whole.every((s) => /passed on whole/.test(s.problem)));
  // Its keys alone read no entry: still the shape.
  const keys = opsEntrySites(write('keys.ts', [...head, send, 'export const has = (o: string) => Object.hasOwn(OPS, o);']));
  assert.deepEqual(
    keys.map((s) => s.problem ?? 'ok'),
    ['ok', 'ok'],
  );
  // No call in the file sends the table: not this shape (the rule's plain `procedure:` finding).
  assert.deepEqual(opsEntrySites(write('unsent.ts', head)), []);
});

test('a call naming one of two paths by `? :` is a site per branch, its input written out or none', async () => {
  const { findSites } = await import('./sites.mjs');
  const repo = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-repo-')));
  mkdirSync(join(repo, 'apps/customer/src'), { recursive: true });
  writeFileSync(
    join(repo, 'apps/customer/src/holds.ts'),
    [
      "export const a = (api: any, ok: boolean, id: string) => api.mutate('bank', ok ? 'holds.accept' : 'holds.deny', { id }, s);",
      "export const b = (api: any, reg: boolean, body: object) => api.mutate('identity', reg ? 'auth.register' : 'auth.login', body, s);",
      // An input that is a `? :` on the very test that picks the call: each value sends its own branch. On another test it stays.
      "export const c = (api: any, rotate: boolean, ids: object) => api.mutate('identity', rotate ? 'keys.rotate' : 'keys.removeOld', rotate ? { keyId: 'k', ...ids } : ids, s);",
      "export const d = (api: any, rotate: boolean, other: boolean, ids: object) => api.mutate('identity', rotate ? 'keys.rotate' : 'keys.removeOld', other ? { keyId: 'k' } : ids, s);",
      '',
    ].join('\n'),
  );
  execFileSync('git', ['init', '-q'], { cwd: repo });
  execFileSync('git', ['add', '.'], { cwd: repo });
  const found = findSites(repo).map((s) => `${s.path} ${s.fan.at} ${s.problem ? 'stays' : 'moves'}`);
  assert.deepEqual(found, [
    'holds.accept 0 moves',
    'holds.deny 1 moves',
    'auth.register 0 stays',
    'auth.login 1 stays',
    'keys.rotate 0 moves',
    'keys.removeOld 1 moves',
    'keys.rotate 0 stays',
    'keys.removeOld 1 stays',
  ]);

  // Written back as one call, each value sending its own branch of the input.
  const { callText } = await import('./index.mjs');
  const { fanIn } = await import('./fan.mjs');
  const file = join(repo, 'apps/customer/src/holds.ts');
  const keys = findSites(repo).filter((s) => s.path?.startsWith('keys.') && !s.problem);
  const changes = new Changes();
  for (const s of keys) rewriteSite(changes, s, s.path.toUpperCase().replace('.', '_'), '@intafaced/contracts/x', false);
  const planned = { hand: [], existing: [] };
  fanIn(changes, planned, [], callText);
  const out = applyEdits(load(file).src, changes.of(file).edits);
  assert.match(out, /=> \(rotate \? api\.call\(KEYS_ROTATE, \{ keyId: 'k', \.\.\.ids \}\) : api\.call\(KEYS_REMOVEOLD, ids\)\);$/m);
  assert.deepEqual(planned.hand, []);
});

test('a call named by a template over a closed set the code lists is one site per value, written back as one call; an open one stays, named', async () => {
  const { callText } = await import('./index.mjs');
  const { fanIn } = await import('./fan.mjs');
  const repo = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-fan-')));
  mkdirSync(join(repo, 'apps/customer/src'), { recursive: true });
  mkdirSync(join(repo, 'apps/admin/src/lib'), { recursive: true });
  // A union written on the parameter, an alias of an `as const` list in another file, and a const: each a closed set.
  writeFileSync(
    join(repo, 'apps/customer/src/actions.ts'),
    "export const STEPS = ['declare', 'resolve'] as const;\nexport type Step = (typeof STEPS)[number];\nexport const NOW = 'clock.now';\n",
  );
  const file = join(repo, 'apps/customer/src/tool-api.ts');
  writeFileSync(
    file,
    [
      "import { NOW, type Step } from './actions';",
      "export const a = (api: any, action: 'pause' | 'resume' | 'cancel', algoId: string) => api.mutate('trade', `algo.${action}`, { algoId }, s);",
      "export const b = (api: any, step: Step, id: string) => api.mutate('ops', `incidents.${step}`, { id }, s);",
      "export const c = (api: any) => api.query('identity', NOW, undefined, s);",
      // The near cases: a wider string, a name assigned again, a value read off an object, and a closed set sent one input.
      "export const d = (api: any, action: string, algoId: string) => api.mutate('trade', `algo.${action}`, { algoId }, s);",
      "export const e = (api: any, action: 'pause' | 'resume', algoId: string) => { action = 'pause'; return api.mutate('trade', `algo.${action}`, { algoId }, s); };",
      "export const f = (api: any, spec: { procedure: string }) => api.mutate('bank', spec.procedure, {}, s);",
      "export const g = (api: any, action: 'pause' | 'resume', body: object) => api.mutate('trade', `algo.${action}`, body, s);",
      '',
    ].join('\n'),
  );
  execFileSync('git', ['init', '-q'], { cwd: repo });
  execFileSync('git', ['add', '.'], { cwd: repo });
  const sites = findSites(repo).filter((s) => s.file === file);
  const row = (s) => `${s.module} ${s.path ?? '?'} ${s.fan ? `${s.fan.at}/${s.fan.size}` : '-'} ${s.problem ?? 'moves'}`;
  assert.deepEqual(sites.map(row), [
    'trade algo.pause 0/3 moves',
    'trade algo.resume 1/3 moves',
    'trade algo.cancel 2/3 moves',
    'ops incidents.declare 0/2 moves',
    'ops incidents.resolve 1/2 moves',
    'identity clock.now - moves',
    "trade ? - service or call named by a template: parameter `action`'s type is not a closed set of strings",
    'trade ? - service or call named by a template: parameter `action` is assigned again',
    // A spec's procedure is wrapper.mjs's: this one's type is written inline, not a type of its file.
    'bank ? - call name passed through a wrapper: its spec is not typed by a type of its file',
    "trade algo.pause 0/2 its `action` sends one input value to 2 records: each one's input type can't be kept",
    "trade algo.resume 1/2 its `action` sends one input value to 2 records: each one's input type can't be kept",
  ]);

  // Every value moved: one call again, each value sent by its own record.
  const changes = new Changes();
  const name = (s) => s.path.toUpperCase().replace('.', '_');
  for (const s of sites.filter((x) => !x.problem)) rewriteSite(changes, s, name(s), '@intafaced/contracts/x', s.path === 'clock.now');
  const planned = { hand: [], existing: [] };
  fanIn(changes, planned, [], callText);
  const out = applyEdits(load(file).src, changes.of(file).edits);
  assert.match(
    out,
    /=> \(action === 'pause' \? api\.call\(ALGO_PAUSE, \{ algoId \}\) : action === 'resume' \? api\.call\(ALGO_RESUME, \{ algoId \}\) : api\.call\(ALGO_CANCEL, \{ algoId \}\)\);$/m,
  );
  assert.match(out, /=> \(step === 'declare' \? api\.call\(INCIDENTS_DECLARE, \{ id \}\) : api\.call\(INCIDENTS_RESOLVE, \{ id \}\)\);$/m);
  assert.match(out, /=> api\.call\(CLOCK_NOW, undefined\);$/m);
  assert.deepEqual(planned.hand, []);

  // One value left: none moves, each named.
  const some = new Changes();
  const algo = sites.filter((s) => s.path?.startsWith('algo.') && !s.problem);
  for (const s of algo.slice(0, 2)) rewriteSite(some, s, name(s), '@intafaced/contracts/x', false);
  const left = { hand: [], existing: [] };
  fanIn(some, left, [], callText);
  assert.deepEqual(some.of(file).edits, []);
  assert.deepEqual(
    left.hand.map((h) => `${h.site.path} ${h.why}`),
    [
      'algo.pause another value of its call stays, and one call sends them all',
      'algo.resume another value of its call stays, and one call sends them all',
    ],
  );
});

test("a guard behind the service's own function or const options is copied whole onto its record; one that checks more names its check, or keeps its call, named", async () => {
  const { procedures, chainOf } = await import('./router.mjs');
  const dir = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-guards-')));
  const { mkdirSync } = await import('node:fs');
  mkdirSync(join(dir, 'src'));
  writeFileSync(
    join(dir, 'src/procedures.ts'),
    [
      "import { scopedProcedure } from '@intafaced/contracts';",
      "export function executeProcedure() { return scopedProcedure('agents:execute', { module: 'agents', person: true, ownSession: 'agents.execute_person_only' }); }",
      'export function requireOpsMfa(ctx) {}',
      "export const opsProcedure = scopedProcedure('campaigns:ops', { module: 'campaigns' }).use(({ ctx, next }) => {\n  requireOpsMfa(ctx);\n  return next();\n});",
      '',
    ].join('\n'),
  );
  writeFileSync(
    join(dir, 'src/router.ts'),
    [
      "import { personProcedure, scopedProcedure, serviceProcedureFor, TRPCError } from '@intafaced/contracts';",
      "import { executeProcedure, opsProcedure as sharedOps } from './procedures.js';",
      "const guards = { module: 'core-ops' as const, plane: 'fiat' as const };",
      "const opsScope = 'admin:compliance' as const;",
      'export function createSvcRouter(deps) {',
      "  const operator = (scope: 'admin:read' | 'admin:write') => scopedProcedure(scope, { module: 'agents', person: true, ownSession: 'agents.fleet_person_only' });",
      "  const readProcedure = () => scopedProcedure('agents:read', { module: 'agents' });",
      '  const reader = scopedProcedure(opsScope, guards);',
      "  const either = (flag) => { if (flag) return scopedProcedure('admin:write'); return scopedProcedure('admin:read'); };",
      '  const requireMfa = (ctx) => {};',
      "  const opsProcedure = scopedProcedure('campaigns:ops', guards).use(({ ctx, next }) => { requireMfa(ctx); return next(); });",
      "  const auditedOps = scopedProcedure('campaigns:ops', guards).use(({ ctx, next }) => { requireMfa(ctx); requireMfa(ctx); return next(); });",
      '  const jobProcedure = publicProcedure.use(({ ctx, next }) => { requireMfa(ctx); return next(); });',
      '  const merchantApi = async () => {};',
      "  const JOB_FORBIDDEN = 'token job is callable only as svc-token';",
      "  const tokenJob = serviceProcedureFor(['svc-token'], { forbidden: JOB_FORBIDDEN });",
      "  const merchantApiProcedure = (scope: 'p2p:read' | 'p2p:write') => scopedProcedure(scope, { module: 'p2p', check: merchantApi });",
      '  return router({',
      "    desk: operator('admin:read').output(o).query(h),",
      '    run: executeProcedure().output(o).mutation(h),',
      '    signer: readProcedure().output(o).query(h),',
      '    inbox: reader.output(o).query(h),',
      "    status: scopedProcedure('admin:read', guards).output(o).query(h),",
      '    pick: either(true).output(o).query(h),',
      '    ops: opsProcedure.output(o).query(h),',
      '    shared: sharedOps.output(o).query(h),',
      '    audited: auditedOps.output(o).query(h),',
      '    job: jobProcedure.output(o).mutation(h),',
      "    dispute: merchantApiProcedure('p2p:write').output(o).mutation(h),",
      '    logoutAll: personProcedure().output(o).mutation(h),',
      "    revoke: personProcedure('identity:write', { module: 'identity' }).output(o).mutation(h),",
      '    mint: tokenJob.output(o).mutation(h),',
      "    ping: serviceProcedureFor(['svc-trade']).output(o).query(h),",
      '  });',
      '}',
      '',
    ].join('\n'),
  );
  const { procedures: found } = procedures(dir);
  const access = Object.fromEntries(
    [...found].map(([path, proc]) => [path, chainOf(proc)]).map(([path, c]) => [path, c.guard?.text ?? c.problems.join('; ')]),
  );
  assert.deepEqual(access, {
    desk: "{ caller: 'scope', scope: 'admin:read', module: 'agents', person: true, ownSession: 'agents.fleet_person_only' }",
    run: "{ caller: 'scope', scope: 'agents:execute', module: 'agents', person: true, ownSession: 'agents.execute_person_only' }",
    signer: "{ caller: 'scope', scope: 'agents:read', module: 'agents' }",
    inbox: "{ caller: 'scope', scope: 'admin:compliance', module: 'core-ops', plane: 'fiat' }",
    status: "{ caller: 'scope', scope: 'admin:read', module: 'core-ops', plane: 'fiat' }",
    // Two returns may be two guards: neither is copied.
    pick: 'guard either() is a function with more than its returned guard: not one a record names',
    // A scope guard and one check of the service's own: the record names the check, in this file or shared from another.
    ops: "{ caller: 'scope', scope: 'campaigns:ops', module: 'core-ops', plane: 'fiat', check: 'requireMfa' }",
    shared: "{ caller: 'scope', scope: 'campaigns:ops', module: 'campaigns', check: 'requireOpsMfa' }",
    // One statement more is not one check: it stays.
    audited: 'guard use() chained: not one a record names',
    // A guard on publicProcedure with a check of its own: no record says that, so it stays.
    job: 'guard use() chained: not one a record names',
    // The service's own check is named on the record, which mounts it from the service's parts.
    dispute: "{ caller: 'scope', scope: 'p2p:write', module: 'p2p', check: 'merchantApi' }",
    // The person's own session only, with no scope or with one and its guards.
    logoutAll: "{ caller: 'person' }",
    revoke: "{ caller: 'person', scope: 'identity:write', module: 'identity' }",
    // A service door keeps its own wording for an unlisted caller; without it, the list alone.
    mint: "{ caller: 'service', callers: ['svc-token'], forbidden: 'token job is callable only as svc-token' }",
    ping: "{ caller: 'service', callers: ['svc-trade'] }",
  });
  const { reasonOf } = await import('./report.mjs');
  assert.equal(reasonOf(access.job), 'guard chained with .use()');
  assert.equal(reasonOf(access.audited), 'guard chained with .use()');
});

test("an anyScope or signedIn guard handed the service's own check as its option names it; the mount is handed it by name, and the old .use() shape stays", async () => {
  const { procedures, chainOf } = await import('./router.mjs');
  const { partsFor } = await import('./guard-check.mjs');
  const { reasonOf } = await import('./report.mjs');
  const dir = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-option-check-')));
  const { mkdirSync } = await import('node:fs');
  mkdirSync(join(dir, 'src'));
  writeFileSync(
    join(dir, 'src/guards.ts'),
    [
      "export const PAY_OR_ONBOARD = ['pay:write', 'pay:onboard'] as const;",
      'export function teamMemberCheck(sql) { return async (ctx) => {}; }',
      'export const membershipExit = (ctx) => {};',
      '',
    ].join('\n'),
  );
  writeFileSync(
    join(dir, 'src/router.ts'),
    [
      "import { anyScopeProcedure, signedInProcedure, router } from '@intafaced/contracts/trpc';",
      "import { membershipExit, PAY_OR_ONBOARD, teamMemberCheck } from './guards.js';",
      'export function createSvcRouter(sql) {',
      '  const teamMember = teamMemberCheck(sql);',
      "  const write = anyScopeProcedure(PAY_OR_ONBOARD, { module: 'pay', check: teamMember });",
      '  const exit = signedInProcedure({ check: membershipExit });',
      // svc-pay's guard before: the check and its database reads in a .use() of many statements.
      "  const old = anyScopeProcedure(PAY_OR_ONBOARD, { module: 'pay' }).use(async ({ ctx, next }) => { const db = await sql(); if (!db) throw new Error('x'); return next(); });",
      '  const shadowed = (teamMember) => router({ inner: write.output(o).mutation(h) });',
      '  return router({',
      '    save: write.output(o).mutation(h),',
      '    decline: exit.output(o).mutation(h),',
      '    old: old.output(o).mutation(h),',
      '    nested: shadowed(1),',
      '  });',
      '}',
      '',
    ].join('\n'),
  );
  const { procedures: found } = procedures(dir);
  const chains = new Map([...found].map(([path, proc]) => [path, chainOf(proc)]));
  const access = Object.fromEntries([...chains].map(([path, c]) => [path, c.problems.length ? c.problems.join('; ') : c.guard.text]));
  assert.deepEqual(access, {
    save: "{ caller: 'anyScope', scopes: ['pay:write', 'pay:onboard'], module: 'pay', check: 'teamMember' }",
    decline: "{ caller: 'signedIn', check: 'membershipExit' }",
    old: 'guard use() chained: not one a record names',
    // Where the record would mount, \`teamMember\` is another function's parameter: the mount would hand it something else.
    'nested.inner': 'guard check teamMember means something else where the record mounts',
  });
  assert.equal(reasonOf(access.old), 'guard chained with .use()');
  assert.equal(reasonOf(access['nested.inner']), 'guard a record cannot name');
  // The mount is handed each check by name beside the router file's refusal reader: a local as it stands, an import added.
  const file = join(dir, 'src/router.ts');
  const reader = { name: 'payRefusal', file: join(dir, 'src/refusal.ts'), exported: true };
  assert.deepEqual(
    partsFor([], file, chains.get('save').guard, () => reader),
    {
      name: '{ refusalOf: payRefusal, checks: { teamMember } }',
      file,
      imports: [{ file: reader.file, name: 'payRefusal' }],
    },
  );
  assert.deepEqual(
    partsFor([], file, chains.get('decline').guard, () => reader),
    {
      name: '{ refusalOf: payRefusal, checks: { membershipExit } }',
      file,
      imports: [
        { file: reader.file, name: 'payRefusal' },
        { file: join(dir, 'src/guards.ts'), name: 'membershipExit' },
      ],
    },
  );
});

test("a guard whose one check runs inside the service's own error mapper names its check; the mount is handed it without next(), and a near shape stays", async () => {
  const { procedures, chainOf } = await import('./router.mjs');
  const { partsFor } = await import('./guard-check.mjs');
  const { reasonOf } = await import('./report.mjs');
  const dir = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-wrapped-')));
  const { mkdirSync } = await import('node:fs');
  mkdirSync(join(dir, 'src'));
  writeFileSync(join(dir, 'src/kit.ts'), 'export async function mappedElsewhere(fn) { return fn(); }\n');
  writeFileSync(
    join(dir, 'src/router.ts'),
    [
      "import { scopedProcedure, router } from '@intafaced/contracts/trpc';",
      "import { mappedElsewhere } from './kit.js';",
      'async function mapped(fn) { try { return await fn(); } catch (e) { throw e; } }',
      'export function createSvcRouter(authority, other) {',
      "  const staffRead = scopedProcedure('ops:read').use(async ({ ctx, next }) =>\n    mapped(async () => {\n      await authority(ctx);\n      return next({ ctx });\n    }),\n  );",
      "  const imported = scopedProcedure('ops:read').use(async ({ ctx, next }) => mappedElsewhere(async () => { await authority(ctx); return next({ ctx }); }));",
      "  const twice = scopedProcedure('ops:read').use(async ({ ctx, next }) => mapped(async () => { await authority(ctx); await authority(ctx); return next({ ctx }); }));",
      "  const reads = scopedProcedure('ops:read').use(async ({ ctx, next }) => mapped(async () => { await authority(other); return next({ ctx }); }));",
      "  const changes = scopedProcedure('ops:read').use(async ({ ctx, next }) => mapped(async () => { await authority(ctx); return next({ ctx: { ...ctx, x: 1 } }); }));",
      '  const shadowed = (authority) => router({ inner: staffRead.output(o).query(h) });',
      '  return router({',
      '    preview: staffRead.output(o).query(h),',
      '    imported: imported.output(o).query(h),',
      '    twice: twice.output(o).query(h),',
      '    reads: reads.output(o).query(h),',
      '    changes: changes.output(o).query(h),',
      '    nested: shadowed(other),',
      '  });',
      '}',
      '',
    ].join('\n'),
  );
  const { procedures: found } = procedures(dir);
  const chains = new Map([...found].map(([path, proc]) => [path, chainOf(proc)]));
  const access = Object.fromEntries([...chains].map(([path, c]) => [path, c.problems.length ? c.problems.join('; ') : c.guard.text]));
  assert.deepEqual(access, {
    preview: "{ caller: 'scope', scope: 'ops:read', check: 'authority' }",
    // A wrapper from another file, a second statement, a check reading more than ctx, a changed context: each stays.
    imported: 'guard use() chained: not one a record names',
    twice: 'guard use() chained: not one a record names',
    reads: 'guard use() chained: not one a record names',
    changes: 'guard use() chained: not one a record names',
    // Where the record would mount, \`authority\` is another function's parameter: the check would read something else.
    'nested.inner': 'guard use() chained: its wrapped check reads a name that means something else where the record mounts',
  });
  for (const why of Object.values(access).filter((t) => !t.startsWith('{'))) assert.equal(reasonOf(why), 'guard chained with .use()');
  // The mount is handed the same check with next() taken out, beside the router file's refusal reader.
  const guard = chains.get('preview').guard;
  const file = join(dir, 'src/router.ts');
  const reader = { name: 'storageRefusal', file, exported: false };
  assert.deepEqual(
    partsFor([{ name: 'svcParts', file, parts: true }], file, guard, () => reader),
    {
      name: '{ refusalOf: storageRefusal, checks: { authority: (ctx) => mapped(async () => { await authority(ctx); }) } }',
      file,
      imports: [],
    },
  );
  assert.equal(
    partsFor([], file, guard, () => undefined),
    undefined,
  );
});

test("a procedure on the service's own founderProcedure names caller founder and mounts with that guard; a near shape is read as what it is", async () => {
  const { procedures, chainOf } = await import('./router.mjs');
  const { founderPartsFor } = await import('./founder-guard.mjs');
  const dir = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-founder-')));
  mkdirSync(join(dir, 'src'));
  writeFileSync(
    join(dir, 'src/founder-procedure.ts'),
    [
      "import { middleware, protectedProcedure } from '@intafaced/contracts/trpc';",
      'export function founderProcedure(authority) {',
      '  const guard = async ({ ctx, next }) => next({ ctx: { ...ctx, founderUserId: await authority(ctx) } });',
      '  return protectedProcedure.use(middleware(guard));',
      '}',
      '',
    ].join('\n'),
  );
  // The same name, built on a scope: not the founder guard.
  writeFileSync(
    join(dir, 'src/other.ts'),
    "import { scopedProcedure } from '@intafaced/contracts';\nexport function founderProcedure(a) { return scopedProcedure('admin:read'); }\n",
  );
  writeFileSync(
    join(dir, 'src/router.ts'),
    [
      "import { protectedProcedure, router, TRPCError } from '@intafaced/contracts/trpc';",
      "import { founderProcedure } from './founder-procedure.js';",
      "import { founderProcedure as scopeFounder } from './other.js';",
      'type Founder = ReturnType<typeof founderProcedure>;',
      'const typed = (founder: Founder) => router({ inner: founder.output(o).query(h) });',
      'const untyped = (founder) => router({ inner: founder.output(o).query(h) });',
      'export function createSvcRouter(deps) {',
      '  const founder = founderProcedure(deps.founderAuthority);',
      '  const lookalike = protectedProcedure.use(async ({ ctx, next }) => {',
      "    if (!(await deps.isFounder(ctx))) throw new TRPCError({ code: 'FORBIDDEN' });",
      '    return next();',
      '  });',
      '  return router({',
      '    list: founder.output(o).query(h),',
      '    direct: founderProcedure(deps.founderAuthority).input(i).output(o).mutation(h),',
      '    typed: typed(founder),',
      '    untyped: untyped(founder),',
      '    named: scopeFounder(deps.founderAuthority).output(o).query(h),',
      '    lookalike: lookalike.output(o).query(h),',
      '  });',
      '}',
      '',
    ].join('\n'),
  );
  const { procedures: found } = procedures(dir);
  const chains = new Map([...found].map(([path, proc]) => [path, chainOf(proc)]));
  const access = Object.fromEntries(
    [...chains].map(([path, c]) => [path, c.problems.length ? c.problems.join('; ') : `${c.guard.text} ${c.guard.founder ?? ''}`.trim()]),
  );
  assert.deepEqual(access, {
    // The record names the founder; the mount is handed the guard expression the procedure stood on, where it stood.
    list: "{ caller: 'founder' } founder",
    direct: "{ caller: 'founder' } founderProcedure(deps.founderAuthority)",
    'typed.inner': "{ caller: 'founder' } founder",
    // A parameter nothing says is the founder guard, a scope guard under the same name, a founder check of its own: none is.
    'untyped.inner': 'guard founder (param) is not one a record names',
    named: "{ caller: 'scope', scope: 'admin:read' }",
    lookalike: 'guard use() chained: not one a record names',
  });
  const file = join(dir, 'src/router.ts');
  const guard = chains.get('list').guard;
  assert.deepEqual(founderPartsFor(file, guard, { name: 'payRefusal', file: join(dir, 'src/errors.ts'), exported: true }), {
    name: '{ refusalOf: payRefusal, founder }',
    file,
    imports: [{ file: join(dir, 'src/errors.ts'), name: 'payRefusal' }],
  });
  // A guard written as a call is handed whole.
  assert.equal(
    founderPartsFor(file, chains.get('direct').guard, { name: 'payRefusal', file, exported: false }).name,
    '{ refusalOf: payRefusal, founder: founderProcedure(deps.founderAuthority) }',
  );
  // No refusal reader: the call stays.
  assert.equal(founderPartsFor(file, guard, undefined), undefined);
});

test("a record naming its service's own check mounts with the router file's parts, else with its refusal reader and the check's export", async () => {
  const { partsFor } = await import('./guard-check.mjs');
  const guard = {
    text: "{ caller: 'scope', scope: 'campaigns:ops', check: 'requireOpsMfa' }",
    check: { name: 'requireOpsMfa', file: '/s/kit.ts', exported: true },
  };
  const reader = { name: 'refusalOf', file: '/s/kit.ts', exported: true };
  const declared = { name: 'p2pParts', file: '/s/router.ts', parts: true };
  assert.equal(
    partsFor([declared], '/s/router.ts', guard, () => reader),
    declared,
  );
  assert.deepEqual(
    partsFor([], '/s/tasks.ts', guard, () => reader),
    {
      name: '{ refusalOf: refusalOf, checks: { requireOpsMfa } }',
      file: '/s/tasks.ts',
      imports: [
        { file: '/s/kit.ts', name: 'refusalOf' },
        { file: '/s/kit.ts', name: 'requireOpsMfa' },
      ],
    },
  );
  // A check another file can't import, or no refusal reader: the call stays.
  assert.equal(
    partsFor([], '/s/tasks.ts', { ...guard, check: { ...guard.check, exported: false } }, () => reader),
    undefined,
  );
  assert.equal(
    partsFor([], '/s/tasks.ts', guard, () => undefined),
    undefined,
  );
});

test('portable: a refused z.unknown() is followed from the record to its source and becomes jsonValueSchema', async () => {
  const { plan, parseWhy } = await import('./portable.mjs');
  const dir = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-portable-')));
  writeFileSync(
    join(dir, 'views.ts'),
    [
      "import { z } from 'zod';",
      'const shape = { id: z.string(), filter: z.unknown() };',
      'export const viewSchema = z.object(shape).strict();',
      'export const listSchema = z.object({ views: z.array(viewSchema), sort: z.unknown().nullable().optional(), n: z.number().refine((x) => x > 0) });',
      '',
    ].join('\n'),
  );
  const record = join(dir, 'views-procedures.ts');
  writeFileSync(
    record,
    [
      "import { listSchema } from './views.js';",
      "export const R = defineProcedure({ name: 'x.views', input: NO_INPUT, output: listSchema });",
      '',
    ].join('\n'),
  );
  const why =
    'x.views.output cannot be exported without losing meaning: x.views.output.views[].filter (z.unknown (no shape: accepts anything)); ' +
    'x.views.output.sort (z.unknown (no shape: accepts anything)); x.views.output.n (.refine/.superRefine (a TypeScript predicate the export drops))';
  assert.equal(parseWhy(why).findings.length, 3);
  const { edits, left } = plan({ views: why }, [record]);
  const f = edits.get(join(dir, 'views.ts'));
  assert.deepEqual([...f.edits.values()].map((e) => e.text).sort(), ['jsonValueSchema', 'jsonValueSchema.optional().nonoptional()']);
  // An answer's refinement with no words to quote stays, named.
  assert.deepEqual(
    left.map((l) => l.at),
    ['x.views.output.n'],
  );
});

test('portable: a leading lookahead that bars one character of the class after it has the same strings without it', async () => {
  const { withoutLeadingLookahead } = await import('./portable.mjs');
  const before = '^(?!-)[a-z0-9-]+(\\.[a-z0-9-]+)+$';
  const after = withoutLeadingLookahead(before);
  assert.equal(after, '^[a-z0-9][a-z0-9-]*(\\.[a-z0-9-]+)+$');
  const a = new RegExp(before);
  const b = new RegExp(after);
  // Every string of up to 5 characters over the class, the dot and one outside character: both say the same.
  const chars = ['a', '0', '-', '.', 'Z'];
  const all = [''];
  for (let n = 0; n < 5; n++)
    for (const s of all.splice(0))
      for (const c of chars) {
        all.push(s + c);
        all.push(s);
      }
  for (const s of new Set(all)) assert.equal(b.test(s), a.test(s), s);
  // Followed from a record to the regex where it is written, through a named schema.
  const { plan } = await import('./portable.mjs');
  const dir = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-portable-')));
  writeFileSync(
    join(dir, 'channels.ts'),
    [
      "import { z } from 'zod';",
      `const domain = z.string().regex(/${before}/, 'a domain');`,
      'export const channelsSchema = z.object({ domains: z.array(domain) });',
      '',
    ].join('\n'),
  );
  const record = join(dir, 'channels-procedures.ts');
  writeFileSync(
    record,
    [
      "import { channelsSchema } from './channels.js';",
      "export const R = defineProcedure({ name: 'x.ch', output: channelsSchema });",
      '',
    ].join('\n'),
  );
  const why = `x.ch.output cannot be exported without losing meaning: x.ch.output.domains[] (regex /${before}/ uses lookaround or backreferences (not in Rust regex))`;
  const { edits } = plan({ ch: why }, [record]);
  assert.deepEqual(
    [...edits.get(join(dir, 'channels.ts')).edits.values()].map((e) => e.text),
    [`/${after}/`],
  );
  // A lookahead it has no plain form for stays.
  assert.equal(withoutLeadingLookahead('^(?=a)[a-z]+$'), undefined);
});

test('portable: an answer refinement with a message is named in the record, once for every place one schema sits', async () => {
  const { plan } = await import('./portable.mjs');
  const dir = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-portable-')));
  writeFileSync(
    join(dir, 'caps.ts'),
    [
      "import { z } from 'zod';",
      "export const viewCapSchema = z.object({ cap: z.number().nullable() }).strict().refine((v) => v.cap !== 0, { message: 'a cap is never zero' });",
      'export const listSchema = z.object({ personalCap: viewCapSchema, sharedCap: viewCapSchema });',
      '',
    ].join('\n'),
  );
  const record = join(dir, 'caps-procedures.ts');
  writeFileSync(
    record,
    [
      "import { listSchema } from './caps.js';",
      "export const R = defineProcedure({ name: 'x.caps', input: NO_INPUT, output: listSchema, samples: [] });",
      '',
    ].join('\n'),
  );
  const refine = '(.refine/.superRefine (a TypeScript predicate the export drops))';
  const why = `x.caps.output cannot be exported without losing meaning: x.caps.output.personalCap ${refine}; x.caps.output.sharedCap ${refine}`;
  const { edits, left } = plan({ caps: why }, [record]);
  assert.deepEqual(left, []);
  assert.deepEqual(
    [...edits.get(record).edits.values()].map((e) => e.text),
    [', outputChecks: { view_cap_holds: { at: ["output.personalCap", "output.sharedCap"], says: "a cap is never zero" } }'],
  );
});

test("portable: an answer refinement whose words are zod 4's `error`, under a chain adding none (`.regex`), is named (svc-pay's wire amount)", async () => {
  const { plan } = await import('./portable.mjs');
  const dir = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-portable-')));
  writeFileSync(
    join(dir, 'wire.ts'),
    [
      "import { z } from 'zod';",
      "export const unsignedAmountSchema = z.string().refine((v) => !v.startsWith('-'), { error: 'Expected an unsigned exact decimal string', abort: true });",
      'export const amount = unsignedAmountSchema.regex(/^\\d+$/);',
      'export const invoiceSchema = z.object({ amount });',
      '',
    ].join('\n'),
  );
  const record = join(dir, 'wire-procedures.ts');
  writeFileSync(
    record,
    [
      "import { invoiceSchema } from './wire.js';",
      "export const R = defineProcedure({ name: 'x.invoice', input: NO_INPUT, output: invoiceSchema, samples: [] });",
      '',
    ].join('\n'),
  );
  const refine = '(.refine/.superRefine (a TypeScript predicate the export drops))';
  const { edits, left } = plan({ r: `x.invoice.output cannot be exported without losing meaning: x.invoice.output.amount ${refine}` }, [
    record,
  ]);
  assert.deepEqual(left, []);
  assert.deepEqual(
    [...edits.get(record).edits.values()].map((e) => e.text),
    [', outputChecks: { unsigned_amount_holds: { at: "output.amount", says: "Expected an unsigned exact decimal string" } }'],
  );
});

test("portable: a refine whose words are a const, in its file or imported, is named in those words (svc-pay's NO_SECRET_MESSAGE)", async () => {
  const { plan } = await import('./portable.mjs');
  const dir = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-portable-')));
  writeFileSync(join(dir, 'words.ts'), "export const SHORT = 'a code is short';\n");
  writeFileSync(
    join(dir, 'reason.ts'),
    [
      "import { z } from 'zod';",
      "import { SHORT } from './words.js';",
      "const NO_SECRET_MESSAGE = 'registries.secret_like_value: credentials are never stored in a registry';",
      'const noSecret = (v: string) => !v.includes("sk_");',
      'export const reasonSchema = z.string().trim().min(3).refine(noSecret, NO_SECRET_MESSAGE);',
      'export const codeSchema = z.string().refine((v) => v.length < 9, { error: SHORT });',
      'export const inputSchema = z.object({ reason: reasonSchema, code: codeSchema });',
      '',
    ].join('\n'),
  );
  const record = join(dir, 'reason-procedures.ts');
  writeFileSync(
    record,
    [
      "import { inputSchema } from './reason.js';",
      "export const R = defineProcedure({ name: 'x.freeze', input: inputSchema, output: NO_INPUT, samples: [] });",
      '',
    ].join('\n'),
  );
  const refine = '(.refine/.superRefine (a TypeScript predicate the export drops))';
  const { edits, left } = plan(
    { r: `x.freeze.input cannot be exported without losing meaning: input.reason ${refine}; input.code ${refine}` },
    [record],
  );
  assert.deepEqual(left, []);
  const written = [...edits.get(record).edits.values()].map((e) => e.text).join('');
  assert.match(
    written,
    /reason_holds: \{ at: "input\.reason", says: "registries\.secret_like_value: credentials are never stored in a registry" \}/,
  );
  assert.match(written, /code_holds: \{ at: "input\.code", says: "a code is short" \}/);
});

test("portable: a refine whose message object is a const is named in its words (svc-pay's restrictedOnlyMessage)", async () => {
  const { plan } = await import('./portable.mjs');
  const dir = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-portable-')));
  writeFileSync(join(dir, 'words.ts'), "export const ONE = { error: 'one of a or b' };\n");
  writeFileSync(
    join(dir, 'category.ts'),
    [
      "import { z } from 'zod';",
      "import { ONE } from './words.js';",
      "const restrictedOnlyMessage = { message: 'extras belong to a restricted category only', path: ['class'] };",
      'const restrictedOnly = (c: { class: string; extra: number }) => c.class === "restricted" || c.extra === 0;',
      'export const inputSchema = z.object({ class: z.string(), extra: z.number(), docs: z.array(z.string().refine((v) => v.length > 2, "a document is 3 or more characters")) }).strict().refine(restrictedOnly, restrictedOnlyMessage);',
      'export const pickSchema = z.object({ a: z.string().optional(), b: z.string().optional() }).refine((v) => !!v.a !== !!v.b, ONE);',
      '',
    ].join('\n'),
  );
  const record = join(dir, 'category-procedures.ts');
  writeFileSync(
    record,
    [
      "import { inputSchema, pickSchema } from './category.js';",
      "export const R = defineProcedure({ name: 'x.preview', input: inputSchema, output: NO_INPUT, samples: [] });",
      "export const P = defineProcedure({ name: 'x.pick', input: pickSchema, output: NO_INPUT, samples: [] });",
      '',
    ].join('\n'),
  );
  const refine = '(.refine/.superRefine (a TypeScript predicate the export drops))';
  const { edits, left } = plan(
    {
      r: `x.preview.input cannot be exported without losing meaning: input ${refine}; input.docs[] ${refine}`,
      p: `x.pick.input cannot be exported without losing meaning: input ${refine}`,
    },
    [record],
  );
  assert.deepEqual(left, []);
  const written = [...edits.get(record).edits.values()].map((e) => e.text).join('');
  assert.match(written, /input_holds: \{ at: "input", says: "extras belong to a restricted category only" \}/);
  assert.match(written, /pick_holds: \{ at: "input", says: "one of a or b" \}/);
  // An element's check is named by the key its list sits under, not as an answer.
  assert.match(written, /docs_holds: \{ at: "input\.docs\[\]", says: "a document is 3 or more characters" \}/);
});

test("portable: a refine whose words are a template is named in them, a helper's parameters filled from each call (svc-pay's words(3, 2000))", async () => {
  const { plan } = await import('./portable.mjs');
  const dir = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-portable-')));
  writeFileSync(
    join(dir, 'kyb.ts'),
    [
      "import { z } from 'zod';",
      'const MAX = 120;',
      'const words = (min: number, max: number) =>',
      '  z.string().trim().refine((t) => t.length >= min && t.length <= max, `${min} to ${max} characters`);',
      'export const nameSchema = z.string().refine((v) => v.length <= MAX, { message: `A name must be 1 to ${MAX} characters` });',
      'export const inputSchema = z.object({ text: words(3, 2000), note: words(1, 2000).nullish(), name: nameSchema });',
      '',
    ].join('\n'),
  );
  const record = join(dir, 'kyb-procedures.ts');
  writeFileSync(
    record,
    [
      "import { inputSchema } from './kyb.js';",
      "export const R = defineProcedure({ name: 'x.ask', input: inputSchema, output: NO_INPUT, samples: [] });",
      '',
    ].join('\n'),
  );
  const refine = '(.refine/.superRefine (a TypeScript predicate the export drops))';
  const { edits, left } = plan(
    { r: `x.ask.input cannot be exported without losing meaning: input.text ${refine}; input.note ${refine}; input.name ${refine}` },
    [record],
  );
  assert.deepEqual(left, []);
  const written = [...edits.get(record).edits.values()].map((e) => e.text).join('');
  assert.match(written, /text_holds: \{ at: "input\.text", says: "3 to 2000 characters" \}/);
  assert.match(written, /note_holds: \{ at: "input\.note", says: "1 to 2000 characters" \}/);
  assert.match(written, /name_holds: \{ at: "input\.name", says: "A name must be 1 to 120 characters" \}/);
});

test("portable: a refinement under .nullable() is the wrapped schema's, named once however many findings sit there", async () => {
  const { plan } = await import('./portable.mjs');
  const dir = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-portable-')));
  writeFileSync(
    join(dir, 'state.ts'),
    [
      "import { z } from 'zod';",
      "export const stateSchema = z.object({ a: z.string().nullable(), b: z.string().nullable() }).strict().refine((s) => (s.a === null) === (s.b === null), 'a and b come together').refine((s) => s.a !== '', 'a is never empty');",
      "export const amountSchema = z.string().refine((v) => v !== '0', 'a figure is above zero');",
      'export const rowSchema = z.object({ current: stateSchema.nullable(), cap: amountSchema.nullable().optional() });',
      '',
    ].join('\n'),
  );
  const record = join(dir, 'state-procedures.ts');
  writeFileSync(
    record,
    [
      "import { stateSchema, rowSchema } from './state.js';",
      "export const S = defineProcedure({ name: 'x.state', input: NO_INPUT, output: stateSchema.nullable(), samples: [] });",
      "export const H = defineProcedure({ name: 'x.history', input: NO_INPUT, output: z.array(rowSchema), samples: [] });",
      '',
    ].join('\n'),
  );
  const refine = '(.refine/.superRefine (a TypeScript predicate the export drops))';
  const { edits, left } = plan(
    {
      s: `x.state.output cannot be exported without losing meaning: x.state.output ${refine}; x.state.output ${refine}`,
      h: `x.history.output cannot be exported without losing meaning: x.history.output[].current ${refine}; x.history.output[].cap ${refine}`,
    },
    [record],
  );
  assert.deepEqual(left, []);
  assert.deepEqual(
    [...edits.get(record).edits.values()].map((e) => e.text),
    [
      ', outputChecks: { state_holds: { at: "output", says: "a is never empty; a and b come together" } }',
      ', outputChecks: { state_holds: { at: "output[].current", says: "a is never empty; a and b come together" }, amount_holds: { at: "output[].cap", says: "a figure is above zero" } }',
    ],
  );
});

test("portable: an input refinement with a message is named in the record's checks, with a placeholder sample per check; a .superRefine with no written message is left, named", async () => {
  const { plan } = await import('./portable.mjs');
  const dir = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-portable-')));
  writeFileSync(
    join(dir, 'review.ts'),
    [
      "import { z } from 'zod';",
      'export const reviewInputSchema = z',
      "  .object({ verdict: z.enum(['accepted', 'rejected']), reason: z.string().refine((t) => t.length >= 3, 'a reason is 3 or more characters').nullish() })",
      '  .strict()',
      "  .refine((i) => (i.verdict === 'rejected') === Boolean(i.reason), { message: 'a rejection needs a reason', path: ['reason'] });",
      'export const noteSchema = z.object({ note: z.string().superRefine(() => {}) });',
      '',
    ].join('\n'),
  );
  const record = join(dir, 'review-procedures.ts');
  const placeholder = "samples: [{ verdict: 'accept', input: {} }, { verdict: 'refuse', input: 42 }]";
  writeFileSync(
    record,
    [
      "import { reviewInputSchema, noteSchema } from './review.js';",
      `export const R = defineProcedure({ name: 'x.review', input: reviewInputSchema, output: NO_INPUT, ${placeholder} });`,
      `export const N = defineProcedure({ name: 'x.note', input: noteSchema, output: NO_INPUT, ${placeholder} });`,
      '',
    ].join('\n'),
  );
  const refine = '(.refine/.superRefine (a TypeScript predicate the export drops))';
  const { edits, left } = plan(
    {
      review: `x.review.input cannot be exported without losing meaning: input ${refine}; input.reason ${refine}`,
      note: `x.note.input cannot be exported without losing meaning: input.note ${refine}`,
    },
    [record],
  );
  assert.deepEqual(left, [{ record: 'x.note', at: 'input.note', why: 'its .superRefine raises no issue the codemod can read' }]);
  assert.deepEqual(
    [...edits.get(record).edits.values()].map((e) => e.text),
    [
      ', checks: { review_input_holds: { at: "input", says: "a rejection needs a reason" }, reason_holds: { at: "input.reason", says: "a reason is 3 or more characters" } }',
      ", { verdict: 'refuse', input: 42, by: 'review_input_holds' }, { verdict: 'refuse', input: 42, by: 'reason_holds' }",
    ],
  );
});

test('portable: a .superRefine is named in the words of each issue it raises, its function inline, local or imported; one issue with no written words leaves it', async () => {
  const { plan } = await import('./portable.mjs');
  const dir = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-portable-')));
  writeFileSync(
    join(dir, 'rules.ts'),
    [
      'export function windowRules(v: { from: number; to: number }, ctx: any) {',
      "  if (v.to < v.from) ctx.addIssue({ code: 'custom', message: 'a window ends after it starts', path: ['to'] });",
      "  if (v.to - v.from > 90) ctx.addIssue({ code: 'custom', message: 'a window is at most 90 days' });",
      '}',
      '',
    ].join('\n'),
  );
  writeFileSync(
    join(dir, 'window.ts'),
    [
      "import { z } from 'zod';",
      "import { windowRules } from './rules.js';",
      'export const windowSchema = z.object({ from: z.number(), to: z.number() }).superRefine(windowRules);',
      "export const tagSchema = z.object({ tag: z.string().superRefine((t, ctx) => { if (t === 'x') ctx.addIssue({ code: 'custom', message: 'a tag is never x' }); }) });",
      "export const loudSchema = z.object({ n: z.string().superRefine((t, ctx) => { ctx.addIssue({ code: 'custom', message: `bad ${t}` }); }) });",
      '',
    ].join('\n'),
  );
  const record = join(dir, 'window-procedures.ts');
  const placeholder = "samples: [{ verdict: 'accept', input: {} }]";
  writeFileSync(
    record,
    [
      "import { windowSchema, tagSchema, loudSchema } from './window.js';",
      `export const W = defineProcedure({ name: 'x.window', input: windowSchema, output: NO_INPUT, ${placeholder} });`,
      `export const T = defineProcedure({ name: 'x.tag', input: tagSchema, output: NO_INPUT, ${placeholder} });`,
      `export const L = defineProcedure({ name: 'x.loud', input: loudSchema, output: NO_INPUT, ${placeholder} });`,
      '',
    ].join('\n'),
  );
  const refine = '(.refine/.superRefine (a TypeScript predicate the export drops))';
  const { edits, left } = plan(
    {
      window: `x.window.input cannot be exported without losing meaning: input ${refine}`,
      tag: `x.tag.input cannot be exported without losing meaning: input.tag ${refine}`,
      loud: `x.loud.input cannot be exported without losing meaning: input.n ${refine}`,
    },
    [record],
  );
  assert.deepEqual(left, [
    { record: 'x.loud', at: 'input.n', why: 'its .superRefine raises an issue with no message written as a string' },
  ]);
  assert.deepEqual(
    [...edits.get(record).edits.values()].map((e) => e.text),
    [
      ', checks: { window_holds: { at: "input", says: "a window ends after it starts; a window is at most 90 days" } }',
      ", { verdict: 'refuse', input: 42, by: 'window_holds' }",
      ', checks: { tag_holds: { at: "input.tag", says: "a tag is never x" } }',
      ", { verdict: 'refuse', input: 42, by: 'tag_holds' }",
    ],
  );
});

test('samples: each input check the record names gets an input that check alone refuses, which the export accepts', async () => {
  const { z } = await contractsZod();
  const input = z
    .object({
      verdict: z.enum(['accepted', 'rejected']),
      reason: z
        .string()
        .trim()
        .refine((t) => t.length >= 3, 'a reason is 3 or more characters')
        .nullish(),
    })
    .strict()
    .refine((i) => (i.verdict === 'rejected') === Boolean(i.reason), { message: 'a rejection needs a reason', path: ['reason'] });
  const checks = {
    review_holds: { at: 'input', says: 'a rejection needs a reason' },
    reason_holds: { at: 'input.reason', says: 'a reason is 3 or more characters' },
  };
  const text = samplesFor({ name: 'x.review', path: 'p', input, checks });
  const samples = Function(`return ${text}`)();
  const by = Object.fromEntries(samples.filter((s) => s.by).map((s) => [s.by, s.input]));
  assert.deepEqual(Object.keys(by).sort(), ['reason_holds', 'review_holds']);
  for (const [name, value] of Object.entries(by)) {
    const r = input.safeParse(value);
    assert.equal(r.success, false, name);
    // Refused by that check's own words only, so the JSON export (which carries it only by name) accepts it.
    assert.deepEqual([...new Set(r.error.issues.map((i) => `${i.code} ${i.message}`))], [`custom ${checks[name].says}`], name);
  }
  // A check on a list's element, the list empty in every candidate whose other fields let it hold one (a list only a
  // restricted kind may fill): the element is tried with the list given one.
  const listed = z
    .object({
      kind: z.enum(['plain', 'restricted']),
      docs: z.array(z.string().refine((v) => v.length > 2, 'a document is 3 or more characters')).max(5),
    })
    .refine((v) => v.kind === 'restricted' || v.docs.length === 0, 'only a restricted kind lists documents');
  const docs = Function(
    `return ${samplesFor({ name: 'x.docs', path: 'p', input: listed, checks: { docs_holds: { at: 'input.docs[]', says: 'a document is 3 or more characters' } } })}`,
  )();
  const refused = docs.find((d) => d.by === 'docs_holds').input;
  assert.deepEqual(
    listed.safeParse(refused).error.issues.map((i) => i.message),
    ['a document is 3 or more characters'],
  );
  // A check no candidate input trips alone is named, never guessed.
  assert.throws(
    () => samplesFor({ name: 'x.never', path: 'p', input: z.object({ a: z.string() }), checks: { never: { at: 'input', says: 'never' } } }),
    /no input found that input check never alone refuses/,
  );
});

test("portable: a service's wire replay samples a JSON-value schema as main's z.unknown(), once, in either sampler", async () => {
  const { withReplayJson } = await import('./portable.mjs');
  for (const head of [
    'function sample(schema: Schema | undefined, defs: Record<string, Schema>, depth = 0): Json {',
    'function sample(schema: unknown, depth = 0): unknown {',
  ]) {
    const src = ['const x = 1;', head, '  return null;', '}', ''].join('\n');
    const once = withReplayJson(src);
    assert.ok(once.includes(`${head}\n  if (acceptsAnyJson(schema)) return null;\n  return null;`));
    assert.ok(once.includes('function acceptsAnyJson(schema: unknown): boolean'));
    assert.equal(withReplayJson(once), once);
  }
  // A replay that reads the service's schemas through another sampler is refused; one that reads none is left as it is.
  assert.equal(withReplayJson("const s = readFileSync('svc.schema.json');\n"), undefined);
  assert.equal(withReplayJson('const y = 2;\n'), 'const y = 2;\n');
});

test("a door's match arms: a pattern over lines, each arm to the next, a literal that is no call skipped", () => {
  const lines = [
    '    match path {',
    '        "a.one" => one()?,',
    '        "b.two"',
    '        | "b.three" => {',
    '            two()?',
    '        }',
    '        "not.a.call" => other(),',
    '        _ => rest(),',
    '    }',
  ];
  const arms = armsOf('src/slices/x.rs', lines, new Map([['a.one'], ['b.two'], ['b.three']]));
  assert.deepEqual(
    arms.map((a) => [a.call, a.from, a.to]),
    [
      ['a.one', 1, 2],
      ['b.two', 2, 6],
      ['b.three', 2, 6],
    ],
  );
});

test("a door's calls.rs rows read as kind, the record's access (or why none) and guarded; a row it can't read stops it", () => {
  const dir = removedAtExit(mkdtempSync(join(tmpdir(), 'door-')));
  mkdirSync(join(dir, 'src/door'), { recursive: true });
  const row = (path, kind, access, guarded) =>
    `Call { path: "${path}", kind: Kind::${kind}, access: Access::${access}, guarded: ${guarded}, }`;
  writeFileSync(
    join(dir, 'src/door/calls.rs'),
    [row('a', 'Query', 'Public', 'false'), row('b', 'Mutation', 'Scope("x:write")', 'true')].join('\n'),
  );
  assert.deepEqual(Object.fromEntries(callsOf(dir, 'x')), {
    a: { kind: 'query', access: { caller: 'public' }, guarded: false },
    b: { kind: 'mutation', access: { caller: 'scope', scope: 'x:write', module: 'x' }, guarded: true },
  });
  // svc-agents' rows: a nested Scoped and Post, a Pre, no guarded flag. Before, the reader threw on the first of them.
  const scoped = (path, scope, person, module, pre, access) =>
    `    Call {
        path: "${path}",
        kind: Kind::Query,
        access: ${access ?? `Access::Scope(Scoped {\n            scope: "${scope}",\n            person: ${person},\n            module: ${module},\n        })`},
        pre: ${pre},
        post: Post {
            key: false,
            sub_account: false,
            lacks_identity_write: false,
        },
        slice: Slice::Runtime,
        has_input: true,
    },`;
  writeFileSync(
    join(dir, 'src/door/calls.rs'),
    [
      scoped('own.inbox', 'agents:read', true, true, 'Pre::None'),
      scoped('own.tool.try', 'agents:execute', false, true, 'Pre::PersonOnly("agents.execute_person_only")'),
      scoped('region.free', 'agents:read', false, false, 'Pre::None'),
      scoped('coach.runSession', 'agents:read', false, true, 'Pre::CoachRun'),
      scoped('odd.pre', 'agents:read', false, true, 'Pre::Odd(3)'),
      scoped('settle', '', false, false, 'Pre::None', 'Access::Settle'),
    ].join('\n'),
  );
  assert.deepEqual(Object.fromEntries(callsOf(dir, 'agents')), {
    'own.inbox': { kind: 'query', access: { caller: 'scope', scope: 'agents:read', module: 'agents', person: true }, guarded: null },
    'own.tool.try': {
      kind: 'query',
      access: { caller: 'scope', scope: 'agents:execute', module: 'agents', ownSession: 'agents.execute_person_only' },
      guarded: null,
    },
    'region.free': { kind: 'query', access: { caller: 'scope', scope: 'agents:read' }, guarded: null },
    'coach.runSession': {
      kind: 'query',
      access: { caller: 'scope', scope: 'agents:read', module: 'agents', check: 'coachRun' },
      guarded: null,
    },
    'odd.pre': { kind: 'query', access: null, why: 'its own middleware Pre::Odd(3), which a record cannot name', guarded: null },
    settle: { kind: 'query', access: null, why: "access Access::Settle, which this reader does not map to a record's", guarded: null },
  });
  assert.equal(
    accessText({ caller: 'scope', scope: 'agents:read', module: 'agents', person: true }),
    "{ caller: 'scope', scope: 'agents:read', module: 'agents', person: true }",
  );
  // svc-bank's rows: `scopedProcedure(scope, guards)` with a nested Region and Kyc. Before, every one of them was named
  // "which this reader does not map to a record's", and its callers stayed by name.
  const bank = (path, fields) =>
    `    Call {\n        path: "${path}",\n        kind: Kind::Query,\n        access: Access::Scope(Scoped {\n${fields
      .map((f) => `            ${f},`)
      .join('\n')}\n        }),\n        slice: Slice::Accounts,\n        has_input: true,\n    },`;
  const kycFull =
    'region: Some(Region {\n                kyc: Some(Kyc {\n                    module: "bank",\n                    min_tier: "full",\n                }),\n            })';
  writeFileSync(
    join(dir, 'src/door/calls.rs'),
    [
      bank('salary.details', ['scope: "bank:read"', 'tier: None', 'person: false', kycFull, 'own_session: None']),
      bank('convertCash.carry', [
        'scope: "bank:write"',
        'tier: Some("full")',
        'person: false',
        'region: Some(Region { kyc: None })',
        'own_session: None',
      ]),
      bank('ops.free', ['scope: "admin:read"', 'tier: None', 'person: true', 'region: None', 'own_session: Some("bank.own_only")']),
      bank('no.tier', ['scope: "bank:read"', 'tier: None', 'person: false', 'region: Some(Region { kyc: None })', 'own_session: None']),
      bank('other.module', ['scope: "bank:read"', 'tier: None', 'person: false', kycFull.replace('"bank"', '"pay"'), 'own_session: None']),
      bank('odd.field', ['scope: "bank:read"', 'tier: None', 'person: false', 'region: None', 'own_session: None', 'plane: Some("x")']),
    ].join('\n'),
  );
  const bankCalls = Object.fromEntries(callsOf(dir, 'bank'));
  assert.deepEqual(bankCalls['salary.details'].access, { caller: 'scope', scope: 'bank:read', module: 'bank' });
  assert.deepEqual(bankCalls['convertCash.carry'].access, { caller: 'scope', scope: 'bank:write', module: 'bank', tier: 'full' });
  assert.deepEqual(bankCalls['ops.free'].access, { caller: 'scope', scope: 'admin:read', person: true, ownSession: 'bank.own_only' });
  for (const path of ['no.tier', 'other.module', 'odd.field']) {
    assert.equal(bankCalls[path].access, null, path);
    assert.match(bankCalls[path].why, /which this reader does not map to a record's/, path);
  }
  // svc-bank's job twins and its reads open to either of two scopes. Before, both were named "Access::Job" and "Access::AnyScope,
  // which this reader does not map to a record's", and the run stopped on the records already written for them.
  const other = (path, access) =>
    `    Call {\n        path: "${path}",\n        kind: Kind::Mutation,\n        access: ${access},\n        slice: Slice::Ops,\n        has_input: true,\n    },`;
  writeFileSync(
    join(dir, 'src/door/calls.rs'),
    [
      other('ops.runDueTransfers', 'Access::Job'),
      other(
        'ops.customerBalances',
        'Access::AnyScope {\n            scopes: &["admin:read", "admin:treasury"],\n            person: false,\n        }',
      ),
      other('ops.personal', 'Access::AnyScope {\n            scopes: &["admin:read"],\n            person: true,\n        }'),
    ].join('\n'),
  );
  assert.match(Object.fromEntries(callsOf(dir, 'bank'))['ops.runDueTransfers'].why, /Access::Job/, 'no mod.rs: the job row stays named');
  writeFileSync(
    join(dir, 'src/door/mod.rs'),
    `            Access::Job => match service {\n                None => Err(unauthenticated_service()),\n                Some("svc-bank") => Ok(()),\n                Some(_) => Err(forbidden("ops job is callable only as svc-bank")),\n            },`,
  );
  const jobs = Object.fromEntries(callsOf(dir, 'bank'));
  assert.deepEqual(jobs['ops.runDueTransfers'].access, {
    caller: 'service',
    callers: ['svc-bank'],
    forbidden: 'ops job is callable only as svc-bank',
  });
  assert.equal(
    accessText(jobs['ops.runDueTransfers'].access),
    "{ caller: 'service', callers: ['svc-bank'], forbidden: 'ops job is callable only as svc-bank' }",
  );
  assert.deepEqual(jobs['ops.customerBalances'].access, { caller: 'anyScope', scopes: ['admin:read', 'admin:treasury'] });
  assert.equal(jobs['ops.personal'].access, null, 'an anyScope a person alone may call has no record form');
  writeFileSync(join(dir, 'src/door/calls.rs'), 'Call { path: "c", kind: Kind::Query, guarded: true, }');
  assert.throws(() => callsOf(dir, 'x'), /can't read/);
});

test("a record's input is held to the door's tree: the same zod parts match, one changed bound does not", async () => {
  const { z } = await contractsZod();
  const nodes = [
    { t: 'object', shape: [['slug', 1]], catchall: 'strict' },
    { t: 'string', checks: [{ k: 'min_length', n: 1 }] },
  ];
  assert.equal(canon(treeOf(z.strictObject({ slug: z.string().min(1) }))), canon(doorTree(nodes, 0)));
  assert.notEqual(canon(treeOf(z.strictObject({ slug: z.string().min(2) }))), canon(doorTree(nodes, 0)));
});

test("a door's unknown is held by a record's z.json(), the any value a JSON body holds, and by nothing narrower", async () => {
  const { z } = await contractsZod();
  const nodes = [
    {
      t: 'object',
      shape: [
        ['key', 1],
        ['value', 2],
      ],
      catchall: 'strict',
    },
    { t: 'enum', values: ['fees'] },
    { t: 'unknown' },
  ];
  const door = canon(doorTree(nodes, 0));
  assert.equal(canon(treeOf(z.strictObject({ key: z.enum(['fees']), value: z.json() }))), door);
  assert.notEqual(canon(treeOf(z.strictObject({ key: z.enum(['fees']), value: z.json().optional() }))), door);
  assert.notEqual(canon(treeOf(z.strictObject({ key: z.enum(['fees']), value: z.union([z.string(), z.number()]) }))), door);
  assert.notEqual(canon(treeOf(z.strictObject({ key: z.enum(['fees']), value: z.lazy(() => z.string()) }))), door);
});

test("a door record is held as the door names it: a refine whatever its arrow's parentheses, a fixed length, and each record the run wrote", async () => {
  const { z } = await contractsZod();
  // svc-bank's recorder names `value=>/[1-9]/.test(value)`; prettier writes the record's `(value) => /[1-9]/.test(value)`.
  knowRefines([['value=>/[1-9]/.test(value)', 'some_nonzero_digit']]);
  const tree = treeOf(
    z.strictObject({ amount: z.string().refine((value) => /[1-9]/.test(value), 'above zero'), currency: z.string().length(3) }),
  );
  assert.equal(tree.shape[0][1].checks[0].id, 'some_nonzero_digit');
  assert.deepEqual(tree.shape[1][1].checks, [{ k: 'length_equals', n: 3 }]);
  // A record the run just wrote is not in the registry yet: it is held all the same. Before, it was skipped, and the run
  // printed "3 records held; 0 differ" over seven new svc-bank records, every one of which differed.
  const registered = { name: 'bank.old', transport: 'trpc' };
  const written = { name: 'bank.new', transport: 'trpc' };
  assert.deepEqual(recordsToHold({ OLD: registered }, [{ NEW: written, base: { service: 'svc-bank' } }]), [written]);
  assert.deepEqual(recordsToHold({ OLD: registered }, []), [registered]);
});

test("a door record's accepted sample is the door's own accepted request, and none is guessed without one", async () => {
  const { z } = await contractsZod();
  const record = { name: 'X', path: 'p', input: z.object({ from: z.string() }) };
  assert.match(samplesFor(record, new Map([['p', { from: '2026-01-01' }]])), /verdict: 'accept', input: \{"from":"2026-01-01"\}/);
  assert.throws(() => samplesFor(record, new Map()), /the door lets through/);
  assert.match(samplesFor(record), /verdict: 'accept'/);
});

test("svc-bank's replay gives each call the first input its door let through; one it refused every way gives none", () => {
  const ans = (byInput) =>
    Object.fromEntries(
      Object.entries(byInput).flatMap(([input, st]) => [
        [`${input} anon`, [401, 0]],
        [`${input} customer`, [st, 1]],
      ]),
    );
  const inputs = { sample: '{"currency":"xxx"}', 'sample-nulls': '{"currency":null}' };
  assert.deepEqual(bankAccepted(inputs, ans({ absent: 400, empty: 400, sample: 412, 'sample-nulls': 400 })), { currency: 'xxx' });
  assert.deepEqual(bankAccepted({ sample: '{"a":1}' }, ans({ absent: 400, empty: 200, sample: 400 })), {});
  assert.equal(typeof bankAccepted(inputs, ans({ absent: 400, empty: 400, sample: 400, 'sample-nulls': 403 })), 'symbol');
  // The recording itself: before, svc-bank's parts were read as svc-agents' and named no call, so every bank record was
  // left with "no accepted input found the door lets through".
  const bank = doorAccepts('crates/svc-bank');
  assert.deepEqual(bank.get('salary.form'), { currency: 'xxx' });
  assert.deepEqual(bank.get('salary.details'), {});
  assert.equal(bank.has('analytics.compare'), false, 'its recorded sample is refused by every caller');
  // A call the replay never got past the door (weed project-state#3724: a bill file, a wallet's signature) takes the input
  // written by hand in record-samples.json; before, its record was left and with it every caller of its room's wrapper.
  assert.deepEqual(bank.get('businessPayouts.prepareRun'), { payrollId: '22222222-2222-4222-8222-222222222222', period: '2026-11' });
  assert.equal(
    [...bank.keys()].some((k) => k.startsWith('//')),
    false,
    'the file says why in a key no call has',
  );
});

test('a type a record reads is imported as a type (contracts builds with verbatimModuleSyntax), beside the value it types', () => {
  const root = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-type-')));
  const git = agentsRepo(root);
  // svc-agents' coach.runSession: its refusal codes are a type and a list of that type, both moved to the shared file.
  writeFileSync(
    join(root, 'services/svc-agents/src/router.ts'),
    [
      "import { z } from 'zod';",
      "export type Kind = 'a' | 'b';",
      "export const KINDS: readonly Kind[] = ['a', 'b'];",
      'export function createAgentsRouter() {',
      "  return router({ own: router({ kind: scopedProcedure('agents:read').output(z.object({ kind: z.enum(KINDS as [Kind, ...Kind[]]) })).query(() => ({ kind: 'a' })) }) });",
      '}',
      '',
    ].join('\n'),
  );
  writeFileSync(
    join(root, 'apps/customer/src/features/agents/agent.ts'),
    "import { z } from 'zod';\nexport const k = (api) => api.query('agents', 'own.kind', undefined, z.object({ kind: z.string() }));\n",
  );
  git('add', '.');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'a typed list');
  const index = join(root, 'tooling/codemod/call-records/index.mjs');
  execFileSync('node', [index, '--module', 'agents', '--callers-only', '--write'], { cwd: root, encoding: 'utf8', stdio: 'pipe' });
  const record = readFileSync(join(root, 'packages/contracts/src/agents-own-procedures.ts'), 'utf8');
  const from = record.match(/import \{([^}]*)\} from ["']\.\/agents-call-schemas\.js["']/)?.[1] ?? '';
  assert.match(from, /\btype Kind\b/, `the type is imported as one: ${from}`);
  assert.match(from, /(^|,)\s*KINDS\b/, 'the list is imported as a value');
});

test('a schema const the moved call left unread goes, and the one it read after it; one still read or impure stays, and an export no file imports loses its export', () => {
  const dir = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-')));
  const file = join(dir, 'prune-schemas-fixture.ts');
  writeFileSync(
    file,
    [
      "import { z } from 'zod';",
      'const inner = z.object({ id: z.string() });',
      'const left = z.array(inner).nullable();',
      'const read = z.string();',
      'export const shared = z.number();',
      'const impure = makeSchema();',
      'export const use = () => read.parse("x") + shared.parse(1);',
      '',
    ].join('\n'),
  );
  pruneSchemas(file);
  const out = readFileSync(file, 'utf8');
  assert.doesNotMatch(out, /const (inner|left) =/);
  assert.match(out, /const read = z\.string\(\);/);
  assert.match(out, /^const shared = z\.number\(\);$/m);
  assert.match(out, /const impure = makeSchema\(\);/);
});

test('a builder or guard object only the moved calls read goes; one still read, exported or not plain stays', () => {
  const file = join(removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-builders-'))), 'router.ts');
  writeFileSync(
    file,
    [
      "const guards = { module: 'core-ops' as const, plane: 'fiat' as const };",
      "const kept = { module: 'core-ops' as const };",
      'const built = { at: Date.now() };',
      "export const shown = { module: 'x' };",
      'export function make() {',
      "  const reader = scopedProcedure('admin:read', guards);",
      "  const writer = scopedProcedure('admin:write', kept);",
      '  return router({ a: writer.query(() => built) });',
      '}',
      '',
    ].join('\n'),
  );
  pruneBuilders(file);
  const out = readFileSync(file, 'utf8');
  assert.doesNotMatch(out, /const (reader|guards) =/);
  assert.match(out, /const writer = scopedProcedure/);
  assert.match(out, /const kept = /);
  assert.match(out, /const built = /);
  assert.match(out, /export const shown = /);
});

test('a schema built on an imported schema, and the literal list only it read, go once no one reads them', () => {
  const file = join(removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-imported-'))), 'screen.tsx');
  writeFileSync(
    file,
    [
      "import { z } from 'zod';",
      "import { decimalSchema } from '../money';",
      "import { makeThing } from '../thing';",
      "const KINDS = ['a', 'b'] as const;",
      "const KEPT = ['c'] as const;",
      'const dead = z.object({ kind: z.enum(KINDS), cap: decimalSchema.nullable() });',
      'const impure = makeThing().nullable();',
      'export const use = () => KEPT[0];',
      '',
    ].join('\n'),
  );
  for (let was = ''; was !== readFileSync(file, 'utf8');) {
    was = readFileSync(file, 'utf8');
    pruneSchemas(file);
    pruneBuilders(file);
  }
  const out = readFileSync(file, 'utf8');
  assert.doesNotMatch(out, /const (dead|KINDS) =/);
  assert.match(out, /const KEPT = /);
  assert.match(out, /const impure = makeThing\(\)/);
});

test('a name a service file re-exports is followed to where it is declared, renamed or not, and a renamed declaration is named', () => {
  const repo = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-reexport-')));
  const put = (path, lines) => {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), `${lines.join('\n')}\n`);
  };
  put('packages/contracts/src/wire.ts', ['export const quantAccountField = { accountId: z.string().optional() };']);
  put('svc/core.ts', [
    "import { z } from 'zod';",
    "import { quantAccountField as accountField } from '@intafaced/contracts/wire';",
    'const keyField = { key: z.string() };',
    'const local = { n: z.number() };',
    'export { accountField, keyField };',
    'export { local as renamed };',
    "export { keyField as passed } from './more.js';",
  ]);
  put('svc/more.ts', ["import { z } from 'zod';", 'export const keyField = { more: z.string() };']);
  put('svc/router.ts', [
    "import { z } from 'zod';",
    "import { accountField, keyField, renamed, passed } from './core.js';",
    'const a = z.object({ ...accountField });',
    'const b = z.object({ ...keyField });',
    'const c = z.object({ ...renamed });',
    'const d = z.object({ ...passed });',
  ]);
  const p = load(join(repo, 'svc/router.ts'));
  const root = (i) => ({ p, node: p.program.body[2 + i].declarations[0].init, where: 'r' });
  const a = closureOf(repo, [root(0)]);
  assert.deepEqual(
    [...a.fromContracts].map(([n, c]) => [n, c.imported]),
    [['accountField', 'quantAccountField']],
  );
  assert.deepEqual(a.problems, []);
  const b = closureOf(repo, [root(1)]);
  assert.deepEqual(
    b.moved.map((m) => m.name),
    ['keyField'],
  );
  assert.deepEqual(b.problems, []);
  assert.deepEqual(closureOf(repo, [root(2)]).problems, ['r: local is re-exported as renamed']);
  assert.deepEqual(closureOf(repo, [root(3)]).problems, ['r: keyField is imported as passed']);
});

test('a generic helper moves with its own type parameter; a package import moves when contracts depends on it, and one that depends on contracts stays, named', () => {
  const repo = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-outside-')));
  const put = (path, lines) => {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), `${lines.join('\n')}\n`);
  };
  put('packages/contracts/src/wire.ts', ['export const unused = 1;']);
  put('packages/contracts/package.json', [JSON.stringify({ dependencies: { zod: '^4', '@intafaced/config': 'workspace:*' } })]);
  put('packages/cyc/package.json', [JSON.stringify({ dependencies: { '@intafaced/contracts': 'workspace:*' } })]);
  put('svc/router.ts', [
    "import { z } from 'zod';",
    "import { sideSchema } from '@intafaced/cyc';",
    "import { cfgSchema } from '@intafaced/config';",
    'function wireEnum<T extends string>(values: readonly [T, ...T[]]) { return z.enum(values as [T, ...T[]]); }',
    "const a = z.object({ state: wireEnum(['ON', 'OFF'] as const), cfg: cfgSchema });",
    'const b = z.object({ side: sideSchema });',
    'const c = z.object({ t: z.custom<T>() });',
  ]);
  const p = load(join(repo, 'svc/router.ts'));
  const root = (i) => ({ p, node: p.program.body[4 + i].declarations[0].init, where: 'r' });
  const a = closureOf(repo, [root(0)]);
  assert.deepEqual(a.problems, []);
  assert.deepEqual(
    a.moved.map((m) => m.name),
    ['wireEnum'],
  );
  assert.deepEqual(
    [...a.fromPackages].map(([s, n]) => [s, [...n]]),
    [['@intafaced/config', ['cfgSchema']]],
  );
  assert.deepEqual(closureOf(repo, [root(1)]).problems, [
    "r: sideSchema comes from @intafaced/cyc, which depends on @intafaced/contracts, so contracts can't import it",
  ]);
  assert.deepEqual(closureOf(repo, [root(2)]).problems, ['r: T is not declared anywhere it can be read'], 'a T no helper declares stays');
});

test("a schema picked by the service's settings is named as such, not as a name nobody declares", () => {
  const repo = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-settings-')));
  mkdirSync(join(repo, 'packages/contracts/src'), { recursive: true });
  writeFileSync(join(repo, 'packages/contracts/src/wire.ts'), 'export const unused = 1;\n');
  writeFileSync(join(repo, 'packages/contracts/package.json'), JSON.stringify({ dependencies: { zod: '^4' } }));
  mkdirSync(join(repo, 'svc'), { recursive: true });
  writeFileSync(
    join(repo, 'svc/router.ts'),
    [
      "import { z } from 'zod';",
      'const base = z.object({ id: z.string() }).strict();',
      "function needsApproval(): boolean { return process.env.NEEDS_APPROVAL === 'true'; }",
      'function inputSchema() { return needsApproval() ? base.extend({ approvalId: z.string() }) : base; }',
      'const a = inputSchema();',
      '',
    ].join('\n'),
  );
  const p = load(join(repo, 'svc/router.ts'));
  const { problems } = closureOf(repo, [{ p, node: p.program.body[4].declarations[0].init, where: 'r' }]);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /needsApproval: reads process\.env, so its schema changes with the service's settings/);
});

test("portable: a door answer's Date becomes its ISO string; a mounted service's stays named", async () => {
  const { plan } = await import('./portable.mjs');
  const dir = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-')));
  writeFileSync(
    join(dir, 'grants.ts'),
    [
      "import { z } from 'zod';",
      'export const grantSchema = z.object({ grantedAt: z.coerce.date(), revokedAt: z.date().nullable() });',
      '',
    ].join('\n'),
  );
  const record = join(dir, 'grants-procedures.ts');
  writeFileSync(
    record,
    [
      "import { grantSchema } from './grants.js';",
      "export const R = defineProcedure({ name: 'x.grant', input: NO_INPUT, output: grantSchema, samples: [] });",
      '',
    ].join('\n'),
  );
  const date = '(Date object (not JSON))';
  const why = `x.grant.output cannot be exported without losing meaning: x.grant.output.grantedAt ${date}; x.grant.output.revokedAt ${date}`;
  const door = plan({ grant: why }, [record], { door: true });
  assert.deepEqual(door.left, []);
  assert.deepEqual(
    [...door.edits.get(join(dir, 'grants.ts')).edits.values()].map((e) => e.text),
    ['z.iso.datetime({ offset: true })', 'z.iso.datetime({ offset: true })'],
  );
  const input = plan(
    { grant: 'x.grant.input cannot be exported without losing meaning: input.scene (z.unknown (no shape: accepts anything))' },
    [record],
    { door: true },
  );
  assert.deepEqual(
    input.left.map((l) => l.at),
    ['input.scene'],
  );
  const mounted = plan({ grant: why }, [record]);
  assert.equal(mounted.edits.size, 0);
  assert.deepEqual(
    mounted.left.map((l) => l.at),
    ['x.grant.output.grantedAt', 'x.grant.output.revokedAt'],
  );
});

test('a customer call whose own schema only refuses an answer moves through callAs, keeping that schema; one that transforms it stays', () => {
  const repo = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-checked-')));
  const file = join(repo, 'apps/customer/src/features/more/Agents.tsx');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(
    file,
    [
      "import { useApi } from '../session';",
      'const mine = z.object({ id: z.string() }).refine((r) => r.id === me);',
      "export const a = (api) => api.query('agents', 'agent.get', { id }, mine, { signal });",
      "export const b = (api) => api.mutate('agents', 'session.close', { id }, z.object({ ok: z.literal(true) }));",
      '',
    ].join('\n'),
  );
  execFileSync('git', ['init', '-q'], { cwd: repo });
  execFileSync('git', ['add', '.'], { cwd: repo });
  const [a, b] = findSites(repo).sort((x, y) => x.node.start - y.node.start);
  assert.equal(checkedCall(a, a.node.arguments[3], ['.refine() (Agents.tsx:2)']), true);
  assert.equal(checkedCall(a, a.node.arguments[3], ['.refine() (x:1)', '.transform() (x:2)']), false, 'a transform changes the answer');
  assert.equal(checkedCall({ ...a, file: join(repo, 'apps/admin/src/x.ts') }, a.node.arguments[3], ['.refine() (x:1)']), false);
  const changes = new Changes();
  rewriteSite(changes, { ...a, checked: 'mine' }, 'AGENTS_AGENT_GET', '@intafaced/contracts/agents-agent-procedures', false);
  rewriteSite(changes, b, 'AGENTS_SESSION_CLOSE', '@intafaced/contracts/agents-session-procedures', false);
  const f = changes.of(file);
  const out = applyEdits(load(file).src, f.edits);
  assert.match(
    out,
    /api => callAs\(api, AGENTS_AGENT_GET, \{ id \}, mine, \{ signal \}\)|\(api\) => callAs\(api, AGENTS_AGENT_GET, \{ id \}, mine, \{ signal \}\)/,
  );
  assert.match(out, /api\.call\(AGENTS_SESSION_CLOSE, \{ id \}\)/);
  assert.deepEqual([...(f.imports.get('../../shared/api') ?? [])], ['callAs']);
  assert.ok(!(f.schemas ?? new Map()).has('mine'), 'the checked schema is kept as written, not retyped');
});

test('a re-run whose records already exist (no record file changes) skips the file-list steps and still runs the rest', () => {
  // The failure it prevents: on 22 Nov 2026 a layer branch re-ran the identity run after main's (#9593) had written the
  // record; prettier was handed no paths and failed, and build, procedures:write and doubles were skipped.
  const root = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-rerun-')));
  const dir = join(root, 'tooling/codemod/call-records');
  const bin = join(root, 'bin');
  const log = join(root, 'calls.log');
  for (const d of [dir, bin, join(root, 'node_modules/.bin'), join(root, 'packages/contracts/src')]) mkdirSync(d, { recursive: true });
  // The real run.mjs, copied to run in the sandbox (its steps are the stubs beside it), never read as text.
  copyFileSync(new URL('./run.mjs', import.meta.url), join(dir, 'run.mjs'));
  const stub = (body) =>
    `#!/usr/bin/env node\nconst { appendFileSync, writeFileSync } = process.getBuiltinModule('node:fs');\nconst a = process.argv.slice(2);\nappendFileSync(${JSON.stringify(log)}, process.getBuiltinModule('node:path').basename(process.argv[1]) + ' ' + a.join(' ') + '\\n');\n${body}\n`;
  const flagOut = (flag, json) => `const i = a.indexOf('${flag}'); if (i >= 0) writeFileSync(a[i + 1], '${json}');`;
  writeFileSync(join(dir, 'index.mjs'), stub(flagOut('--json', '{"records":[],"rewritten":1,"hand":[]}')));
  writeFileSync(join(dir, 'samples.mjs'), stub(flagOut('--unportable', '{}')));
  for (const f of ['portable.mjs', 'refusals.mjs', 'door-check.mjs', 'doubles.mjs', 'dead-hand-schemas.mjs'])
    writeFileSync(join(dir, f), stub(''));
  // Like the real prettier: no paths is an error.
  writeFileSync(
    join(root, 'node_modules/.bin/prettier'),
    stub("if (!a.some((x) => !x.startsWith('--') && x !== 'warn')) process.exit(2);"),
  );
  writeFileSync(join(bin, 'pnpm'), stub(''));
  for (const f of [join(root, 'node_modules/.bin/prettier'), join(bin, 'pnpm')]) execFileSync('chmod', ['+x', f]);
  writeFileSync(join(root, '.gitignore'), 'node_modules\nbin\ncalls.log\n');
  writeFileSync(join(root, 'packages/contracts/src/identity-procedures.ts'), 'export {};\n');
  const git = (...a) => execFileSync('git', a, { cwd: root, stdio: 'ignore' });
  git('init', '-q');
  git('add', '.');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'records already written');
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
  execFileSync('node', [join(dir, 'run.mjs'), '--module', 'identity', '--service', 'svc-identity', '--refusals', '--door', 'x'], {
    cwd: root,
    env,
    stdio: 'pipe',
  });
  const calls = readFileSync(log, 'utf8').trim().split('\n');
  assert.ok(
    !calls.some((c) => /^(prettier|samples|portable|refusals|door-check)\.mjs? /.test(c) || c.startsWith('prettier ')),
    calls.join('\n'),
  );
  assert.ok(
    calls.some((c) => c.startsWith('pnpm procedures:write')),
    calls.join('\n'),
  );
  assert.ok(
    calls.some((c) => c.startsWith('doubles.mjs --write')),
    calls.join('\n'),
  );
  // Step 7, after the doubles: the hand schemas the moved callers were the last to name go in the same change.
  const doubles = calls.findIndex((c) => c.startsWith('doubles.mjs --write'));
  assert.ok(doubles >= 0 && calls.findIndex((c) => c.startsWith('dead-hand-schemas.mjs --write')) > doubles, calls.join('\n'));
});

test("a call whose router writes no answer schema takes its callers' one pure zod schema; callers that disagree, check or parse with none keep it", () => {
  const repo = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-answer-')));
  const file = join(repo, 'apps/customer/src/features/session/passkey.ts');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(
    file,
    [
      "import { z } from 'zod';",
      'const options = z.object({ challenge: z.string(), timeout: z.number().optional() });',
      'const same = options;',
      "export const a = (api) => api.mutate('identity', 'auth.stepUpOptions', {}, options);",
      "export const b = (api) => api.mutate('identity', 'auth.stepUpOptions', {}, same, { signal });",
      "export const c = (api) => api.mutate('identity', 'webauthn.registerOptions', {}, options);",
      "export const d = (api) => api.mutate('identity', 'webauthn.registerOptions', {}, z.object({ challenge: z.string(), timeout: z.number().optional() }));",
      "export const e = (api) => api.mutate('identity', 'webauthn.authOptions', {}, options.refine((o) => o.challenge !== ''));",
      '',
    ].join('\n'),
  );
  execFileSync('git', ['init', '-q'], { cwd: repo });
  execFileSync('git', ['add', '.'], { cwd: repo });
  const sites = findSites(repo).sort((x, y) => x.node.start - y.node.start);
  const of = (path) =>
    answerFromCallers(
      repo,
      sites.filter((s) => s.path === path),
      { schemaOf: schemaArgOf, checksOf: answerChecks },
    );
  const moved = of('auth.stepUpOptions');
  assert.ok(moved.output, moved.why);
  assert.equal(text(moved.output.p, moved.output.node), 'options', "the record takes the caller's schema as the caller names it");
  assert.match(of('webauthn.registerOptions').why ?? '', /passkey\.ts:6 and .*passkey\.ts:7 parse it with different schemas/);
  assert.match(of('webauthn.authOptions').why ?? '', /not pure zod \(\.refine\(\)/);
  const reader = { ...sites[0], node: sites[0].node, reader: true };
  const none = answerFromCallers(repo, [reader], { schemaOf: () => undefined, checksOf: answerChecks });
  assert.match(none.why ?? '', /with its own reader function, not a zod schema/);
});

test("a caller's answer schema read through a namespace import (`p.teamSchema`) is taken as the name its file declares, and its closure follows it", () => {
  const dir = 'apps/customer/src/features/pay/portal';
  const repo = plantRepo('call-records-namespace-', {
    'packages/contracts/src/ids.ts': ['export const ID = 1;'],
    [`${dir}/schemas.ts`]: [
      "import { z } from 'zod';",
      "const role = z.enum(['owner', 'viewer']);",
      'export const teamSchema = z.object({ id: z.string(), role });',
    ],
    [`${dir}/api.ts`]: [
      "import * as p from './schemas';",
      "export const a = (api) => api.query('pay', 'merchantOps.team.me', {}, p.teamSchema);",
    ],
  });
  const sites = findSites(repo).filter((s) => s.path === 'merchantOps.team.me');
  assert.equal(sites.length, 1);
  const taken = answerFromCallers(repo, sites, { schemaOf: schemaArgOf, checksOf: answerChecks });
  assert.ok(taken.output, taken.why);
  assert.equal(text(taken.output.p, taken.output.node), 'teamSchema', 'the record writes the name, not the namespace');
  assert.equal(taken.output.p.file, join(repo, dir, 'schemas.ts'));
  const closure = closureOf(repo, [{ ...taken.output, where: 'merchantOps.team.me output' }]);
  assert.deepEqual(closure.problems, []);
  assert.deepEqual(
    closure.moved.map((m) => m.name),
    ['role', 'teamSchema'],
  );
});

test("a namespace member its file re-exports from contracts (`export { catalogueSchema } from '@intafaced/contracts/x'`) is that contracts name, not `*`", () => {
  const dir = 'apps/customer/src/features/pay/portal/settings/developers';
  const repo = plantRepo('call-records-namespace-reexport-', {
    'packages/contracts/src/pay-portal-schemas.ts': [
      "import { z } from 'zod';",
      'export const catalogueSchema = z.object({ events: z.array(z.string()) });',
    ],
    [`${dir}/schemas.ts`]: ["export { catalogueSchema } from '@intafaced/contracts/pay-portal-schemas';"],
    [`${dir}/client.ts`]: [
      "import * as s from './schemas';",
      "export const a = (api) => api.query('pay', 'merchantOps.webhooks.catalogue', {}, s.catalogueSchema);",
    ],
  });
  const sites = findSites(repo).filter((x) => x.path === 'merchantOps.webhooks.catalogue');
  assert.equal(sites.length, 1);
  const taken = answerFromCallers(repo, sites, { schemaOf: schemaArgOf, checksOf: answerChecks });
  assert.ok(taken.output, taken.why);
  assert.equal(text(taken.output.p, taken.output.node), 'catalogueSchema', 'the record writes the name, not the namespace');
  const closure = closureOf(repo, [{ ...taken.output, where: 'merchantOps.webhooks.catalogue output' }]);
  assert.deepEqual(closure.problems, [], 'before: "* is not a declaration in .../schemas.ts"');
  assert.equal(closure.fromContracts.get('catalogueSchema')?.imported, 'catalogueSchema');
});

test("a caller reading its answer schema from the map by name (`bankReads['x']`) parses with the schema useBankRead('x') does: one schema, the map's entry (#3755)", () => {
  const money = 'apps/customer/src/features/money';
  const repo = plantRepo('call-records-keyed-read-', {
    [`${money}/contracts-earn.ts`]: [
      "import { z } from 'zod';",
      "export const earnReads = { 'autoInvest.policy': z.object({ enabled: z.boolean() }) } as const;",
    ],
    [`${money}/contracts.ts`]: ["import { earnReads } from './contracts-earn';", 'export const bankReads = { ...earnReads } as const;'],
    [`${money}/components.tsx`]: [
      "import { bankReads } from './contracts';",
      'export function useBankRead(p, i, e = true) { return bankReads[p]; }',
    ],
    [`${money}/Earn.tsx`]: [
      "import { useBankRead } from './components';",
      "import { bankReads } from './contracts';",
      "export const a = () => useBankRead('autoInvest.policy', undefined);",
      "export const b = (api) => api.query('bank', 'autoInvest.policy', undefined, bankReads['autoInvest.policy']);",
    ],
  });
  const sites = findSites(repo).filter((s) => s.path === 'autoInvest.policy' && s.shape !== 'keyed-schema');
  assert.equal(sites.length, 2);
  for (const order of [sites, [...sites].reverse()]) {
    const taken = answerFromCallers(repo, order, { schemaOf: schemaArgOf, checksOf: answerChecks });
    assert.ok(taken.output, taken.why);
    assert.equal(taken.output.p.file, join(repo, money, 'contracts-earn.ts'), 'the record takes the entry, never the map read');
    assert.match(text(taken.output.p, taken.output.node), /^z\.object\(\{ enabled/);
  }
});

test('a helper that would move under a name the group imports from contracts is that copy when it reads the same, and a clash when not', () => {
  const app = 'apps/customer/src/features/pay';
  const repo = plantRepo('call-records-contracts-name-', {
    'packages/contracts/src/pay-founder.ts': ["import { z } from 'zod';", 'export const id = z.string().guid();'],
    'services/svc-pay/src/router.ts': [
      "import { z } from 'zod';",
      "import { id } from '@intafaced/contracts/pay-founder';",
      'export const input = z.object({ id });',
    ],
    [`${app}/schemas.ts`]: ["import { z } from 'zod';", 'export const id = z.string().guid();'],
    [`${app}/other.ts`]: ["import { z } from 'zod';", 'export const id = z.string().min(1);'],
    [`${app}/api.ts`]: [
      "import { z } from 'zod';",
      "import { id } from './schemas';",
      'export const same = z.object({ id, at: z.string() });',
    ],
    [`${app}/api-other.ts`]: ["import { z } from 'zod';", "import { id } from './other';", 'export const differs = z.object({ id });'],
  });
  const init = (f, name) =>
    load(join(repo, f)).program.body.find((s) => s.declaration?.declarations?.[0]?.id.name === name).declaration.declarations[0].init;
  const input = {
    p: load(join(repo, 'services/svc-pay/src/router.ts')),
    node: init('services/svc-pay/src/router.ts', 'input'),
    where: 'x input',
  };
  const same = closureOf(repo, [input, { p: load(join(repo, app, 'api.ts')), node: init(`${app}/api.ts`, 'same'), where: 'x output' }]);
  assert.deepEqual(same.problems, []);
  assert.deepEqual(
    same.moved.map((m) => m.name),
    [],
    "the app's `id` reads as contracts' own: it is read from there, never declared beside it",
  );
  assert.ok(same.fromContracts.has('id'));
  const differs = closureOf(repo, [
    input,
    { p: load(join(repo, app, 'api-other.ts')), node: init(`${app}/api-other.ts`, 'differs'), where: 'x output' },
  ]);
  assert.match(differs.problems.join('; '), /id clashes with another id the record imports from packages\/contracts\/src\/pay-founder\.ts/);
});

test("a portal list's answer is a page of the row schema its callers name, through `import * as ns`", () => {
  const portal = 'apps/customer/src/features/pay/portal';
  const repo = plantRepo('call-records-list-answer-', {
    'packages/contracts/src/procedure.ts': ['export const defineProcedure = (r) => r;'],
    [`${portal}/api-tools.ts`]: [
      'export function portalTools(api) {',
      "  const query = (procedure: string, input, schema, signal) => api.query('pay', procedure, input, schema, { signal });",
      '  const list = (procedure: string, item, input, signal) => query(procedure, input, item, signal);',
      '  return { query, list };',
      '}',
      'export type PortalTools = ReturnType<typeof portalTools>;',
    ],
    [`${portal}/settings/b-client.ts`]: ['export type SettingsBTools = {};'],
    [`${portal}/schemas.ts`]: [
      "import { z } from 'zod';",
      'const stamp = z.string();',
      'export const rowSchema = z.object({ id: z.string(), at: stamp });',
      'export const otherRowSchema = z.object({ id: z.string() });',
    ],
    [`${portal}/a.ts`]: [
      "import * as p from './schemas';",
      "import type { PortalTools } from './api-tools';",
      'export const a = ({ list }: PortalTools) => ({',
      "  rows: (signal) => list('merchantOps.rows.list', p.rowSchema, {}, signal),",
      "  other: (signal) => list('merchantOps.other.list', p.otherRowSchema, {}, signal),",
      '});',
    ],
    [`${portal}/b.ts`]: [
      "import * as shared from './schemas';",
      "import type { PortalTools } from './api-tools';",
      'export const b = ({ list, query }: PortalTools) => ({',
      "  rows: (signal) => list('merchantOps.rows.list', shared.rowSchema, { limit: 5 }, signal),",
      "  other: (signal) => query('merchantOps.other.list', {}, shared.otherRowSchema, signal),",
      '});',
    ],
  });
  const sites = findSites(repo).sort((x, y) => x.file.localeCompare(y.file) || x.node.start - y.node.start);
  const of = (path) =>
    answerFromCallers(
      repo,
      sites.filter((s) => s.path === path),
      { schemaOf: schemaArgOf, checksOf: answerChecks, itemOf: listItemOf },
    );
  // Two callers name one row through two namespaces: one declaration, so one answer, the page of it.
  const rows = of('merchantOps.rows.list');
  assert.ok(rows.output, rows.why);
  assert.equal(rows.output.page, true);
  const c = closureOf(repo, [{ ...rows.output, where: 'rows output' }]);
  assert.deepEqual(c.problems, []);
  assert.deepEqual(
    c.moved.map((m) => m.name),
    ['stamp', 'rowSchema'],
  );
  assert.equal(pageOf(text(rows.output.p, rows.output.node)), 'z.object({ items: z.array(rowSchema), nextCursor: z.string().nullable() })');
  // A list and a query of one path parse different answers (a page of the row, the row): the record can take only one.
  assert.match(of('merchantOps.other.list').why ?? '', /parse it with different schemas/);
});

/** A scratch repo with these files, committed so `git ls-files` sees them. */
function plantRepo(prefix, files) {
  const repo = removedAtExit(mkdtempSync(join(tmpdir(), prefix)));
  for (const [path, lines] of Object.entries(files)) {
    mkdirSync(join(repo, dirname(path)), { recursive: true });
    writeFileSync(join(repo, path), `${lines.join('\n')}\n`);
  }
  execFileSync('git', ['init', '-q'], { cwd: repo });
  execFileSync('git', ['add', '.'], { cwd: repo });
  return repo;
}

test("a bank write spec's `procedure: 'x.y'` becomes `record: RECORD`, its hand schema's checks kept in view; a near case stays named", () => {
  const money = 'apps/customer/src/features/money';
  const repo = plantRepo('call-records-spec-', {
    [`${money}/contracts-earn.ts`]: [
      "import { z } from 'zod';",
      "export const earnWrites = { 'earn.deposit': z.object({ positionId: z.string() }), 'earn.withdraw': z.object({ id: z.string() }).refine((x) => x.id !== '') };",
    ],
    [`${money}/components.tsx`]: ['export type ActionSpec = { title: string; procedure: string; notes: string[]; input: () => object };'],
    [`${money}/Earn.tsx`]: [
      "import { type ActionSpec } from './components';",
      "export const deposit = (open: (s: ActionSpec) => void) => open({ title: 'In', procedure: 'earn.deposit', notes: [], input: () => ({}) });",
      "export const withdraw = (): ActionSpec => ({ title: 'Out', procedure: 'earn.withdraw', notes: [], input: () => ({}) });",
      // Near cases: a spec named by a template, and a list of reads that is no spec.
      'export const life = (a: string): ActionSpec => ({ title: a, procedure: `autoInvest.${a}`, notes: [], input: () => ({}) });',
      "export const sources = { incoming: { procedure: 'ramps.onramps', label: 'in' } };",
    ],
    // A spec-shaped object in a file that never names ActionSpec is no write spec.
    [`${money}/Other.tsx`]: ["export const o = { title: 'x', procedure: 'cards.issue', notes: [], input: () => ({}) };"],
  });
  const sites = findSites(repo).filter((s) => s.shape !== 'keyed-schema');
  const at = (path) => sites.find((s) => s.path === path);
  assert.deepEqual(
    sites.filter((s) => s.shape === 'write-spec').map((s) => [s.module, s.path, s.kind]),
    [
      ['bank', 'earn.deposit', 'mutation'],
      ['bank', 'earn.withdraw', 'mutation'],
    ],
  );
  for (const path of ['ramps.onramps', 'cards.issue']) assert.equal(at(path)?.shape, 'procedure-prop', path);
  assert.ok(
    sites.some((s) => s.shape === 'procedure-prop' && s.path === undefined),
    'the template stays named',
  );
  // The hand schema the dialog held each answer to: a check there is found, so that spec is left for its check to move.
  assert.deepEqual(answerChecks(at('earn.deposit').schema.p, at('earn.deposit').schema.node), []);
  assert.match(answerChecks(at('earn.withdraw').schema.p, at('earn.withdraw').schema.node)[0], /^\.refine\(\) \(.*contracts-earn\.ts:2\)$/);
  assert.equal(schemaArgOf(at('earn.deposit')), undefined);

  const changes = new Changes();
  rewriteSite(changes, at('earn.deposit'), 'BANK_EARN_DEPOSIT', '@intafaced/contracts/bank-earn-procedures', false);
  const f = changes.of(at('earn.deposit').file);
  const code = applyEdits(load(at('earn.deposit').file).src, f.edits);
  assert.match(code, /open\(\{ title: 'In', record: BANK_EARN_DEPOSIT, notes: \[\], input: \(\) => \(\{\}\) \}\)/);
  assert.match(code, /procedure: 'earn\.withdraw'/, 'only the moved spec changes');
  assert.deepEqual(
    [...f.imports].map(([spec, names]) => [spec, [...names]]),
    [['@intafaced/contracts/bank-earn-procedures', ['BANK_EARN_DEPOSIT']]],
  );
});

test("a bank write spec's `procedure:` picked by a `? :` chain is one site per call, written back as one `record: t ? A : B`", async () => {
  const { fanIn } = await import('./fan.mjs');
  const { callText } = await import('./index.mjs');
  const money = 'apps/customer/src/features/money';
  const repo = plantRepo('call-records-spec-fan-', {
    [`${money}/contracts-business.ts`]: [
      "import { z } from 'zod';",
      "export const businessWrites = { 'business.approve': z.object({ a: z.string() }), 'business.reject': z.object({ ok: z.literal(true) }), 'business.cancel': z.object({ ok: z.literal(true) }) };",
    ],
    [`${money}/components.tsx`]: ['export type ActionSpec = { title: string; procedure: string; notes: string[]; input: () => object };'],
    [`${money}/Approvals.tsx`]: [
      "import { type ActionSpec } from './components';",
      "export const act = (open: (s: ActionSpec) => void, action: string) => open({ title: 'Act', procedure: action === 'approve' ? 'business.approve' : action === 'reject' ? 'business.reject' : 'business.cancel', notes: [], input: () => ({}) });",
    ],
  });
  const sites = findSites(repo).filter((s) => s.shape === 'write-spec');
  assert.deepEqual(
    sites.map((s) => `${s.path} ${s.fan.at}/${s.fan.size} ${s.fan.test ?? '-'} ${s.problem ?? 'moves'}`),
    ["business.approve 0/3 action === 'approve' moves", "business.reject 1/3 action === 'reject' moves", 'business.cancel 2/3 - moves'],
  );
  assert.ok(
    sites.every((s) => s.schema),
    'each call keeps its hand schema in view',
  );
  const changes = new Changes();
  for (const s of sites)
    rewriteSite(changes, s, `BANK_${s.path.split('.')[1].toUpperCase()}`, '@intafaced/contracts/bank-business-procedures', false);
  const planned = { hand: [], existing: [] };
  fanIn(changes, planned, [], callText);
  const file = join(repo, `${money}/Approvals.tsx`);
  const code = applyEdits(load(file).src, changes.of(file).edits);
  assert.match(code, /record: action === 'approve' \? BANK_APPROVE : action === 'reject' \? BANK_REJECT : BANK_CANCEL, notes/);
  assert.deepEqual(planned.hand, []);
});

test('dead-hand-schemas deletes only the bank hand schemas no caller spells, each with its own comment', async () => {
  const { deadHandSchemas, deleteDead } = await import('./dead-hand-schemas.mjs');
  const money = 'apps/customer/src/features/money';
  const repo = plantRepo('dead-hand-', {
    [`${money}/contracts-earn.ts`]: [
      "import { z } from 'zod';",
      '/** A schema above the map, its comment closed before the code. */',
      'const kept = z.string();',
      'export const earnReads = {',
      "  'earn.pools': z.array(z.string()),",
      '  /** Nobody reads this one. */',
      "  'earn.dead': z.object({ a: z.string() }),",
      "  'earn.byTest': z.string(),",
      "  'earn.byType': z.string(),",
      "  'earn.stubbed': z.string(),",
      "  'eligibility.get': z.string(),",
      '} as const;',
      'export const earnWrites = {',
      // Moved to its record: only a refusal copy's key and a check picked by the write's name still spell it (#3755).
      "  'earn.deposit': z.object({ positionId: z.string() }),",
      "  'earn.byCase': z.string(),",
      "  'autoInvest.cancel': z.object({ ok: z.literal(true) }),",
      "  'ramps.setWithdrawDestination': z.object({ kind: z.string() }),",
      '} as const;',
    ],
    [`${money}/Earn.tsx`]: [
      "export const a = useBankRead('earn.pools', undefined);",
      // A template that starts with a call's segment names what it can spell; one that starts with a value names nothing.
      'export const b = (action: string) => ({ procedure: `autoInvest.${action}` });',
      'export const c = (x: string, y: string) => `${x}.${y}`;',
      // A copy key is words, never a call, though it starts like one.
      'export const d = (state: string) => t(`eligibility.${state}`);',
      "type E = z.infer<(typeof earnReads)['earn.byType']>;",
      "export const f = (procedure: string) => (procedure === 'earn.deposit' ? 1 : 0);",
      "export const g = (procedure: string) => { switch (procedure) { case 'earn.deposit': return 1; } };",
      "export const h = { procedure: 'earn.byCase' };",
    ],
    // A file of words keys its sentences by the write's name; it calls nothing.
    [`${money}/money-refusal-copy.ts`]: ["export const CHECKED = new Set(['earn.deposit']);"],
    // A test names an entry only by reading it from its map; a stubbed answer keyed by the name is not a caller.
    [`${money}/earn.test.ts`]: [
      "expect(bankReads['earn.byTest'].parse('x')).toBe('x');",
      "const reads = { 'earn.stubbed': { status: 'ready' } };",
    ],
    [`${money}/earn.mock.mjs`]: ["export const answers = { 'earn.stubbed': 'x' };"],
  });
  assert.deepEqual(
    deadHandSchemas(repo).map((h) => h.name),
    ['earn.dead', 'earn.stubbed', 'eligibility.get', 'earn.deposit', 'ramps.setWithdrawDestination'],
  );
  const deleted = deleteDead(repo);
  assert.equal(deleted.length, 5);
  const after = readFileSync(join(repo, `${money}/contracts-earn.ts`), 'utf8');
  assert.doesNotMatch(after, /earn\.dead|Nobody reads|setWithdrawDestination|earn\.stubbed|eligibility\.get/);
  for (const kept of [
    'earn.pools',
    'earn.byTest',
    'earn.byType',
    'earn.byCase',
    'autoInvest.cancel',
    'const kept = z.string();',
    'A schema above the map',
  ])
    assert.ok(after.includes(kept), kept);
  forget(join(repo, `${money}/contracts-earn.ts`));
  assert.deepEqual(deadHandSchemas(repo), [], 'a second run finds nothing: safe to rerun');
});

test('a deleted hand schema takes the imports only it read: a name still read, or a type, stays', async () => {
  // contracts-payments.ts on main (weed project-state#3755): deleting transfers.listSchedules left
  // BANK_TRANSFERS_LIST_SCHEDULES imported and unread (eslint/no-unused-vars).
  const { unusedImportsDropped } = await import('./dead-hand-schemas.mjs');
  const src = [
    "import { z } from 'zod';",
    "import { BANK_A, BANK_B } from '@intafaced/contracts/bank-a-procedures';",
    "import { BANK_C } from '@intafaced/contracts/bank-c-procedures';",
    "import type { Row } from './rows';",
    "export const reads = { 'a.b': BANK_B.output, 'a.c': z.string() } as const;",
    'export type R = Row;',
    '',
  ].join('\n');
  assert.equal(
    unusedImportsDropped(src),
    [
      "import { z } from 'zod';",
      "import { BANK_B } from '@intafaced/contracts/bank-a-procedures';",
      "import type { Row } from './rows';",
      "export const reads = { 'a.b': BANK_B.output, 'a.c': z.string() } as const;",
      'export type R = Row;',
      '',
    ].join('\n'),
  );
});

test("a map read of a hand schema whose call has a record reads the record's schema, so the copy goes; one with no record stays", async () => {
  // svc-bank on main (weed project-state#3755): loans.projection, loans.payoffQuote, ramps.destinations.rename and
  // sharedPots.invite had records and no caller by name, yet a test's `bankReads['x'].parse` or a write check's
  // `(typeof bankWrites)['x']` kept each hand copy alive.
  const { deadHandSchemas, readRecords } = await import('./dead-hand-schemas.mjs');
  const money = 'apps/customer/src/features/money';
  const repo = plantRepo('record-reads-', {
    'packages/contracts/src/bank-loans-procedures.ts': [
      "const base = { service: 'svc-bank', module: 'bank', transport: 'trpc' } as const;",
      'export const BANK_LOANS_QUOTE = defineProcedure({',
      '  ...base,',
      "  path: 'loans.quote',",
      '});',
      'export const BANK_LOANS_INVITE = defineProcedure({',
      '  ...base,',
      "  path: 'loans.invite',",
      '});',
    ],
    [`${money}/contracts-loans.ts`]: [
      "import { z } from 'zod';",
      'export const loansReads = {',
      "  'loans.quote': z.string(),",
      "  'loans.own': z.string(),",
      '} as const;',
      "export const loansWrites = { 'loans.invite': z.object({ id: z.string() }), 'loans.ownWrite': z.string() } as const;",
    ],
    [`${money}/contracts.ts`]: [
      "import { z } from 'zod';",
      "import { loansWrites } from './contracts-loans';",
      'export const bankWrites = { ...loansWrites } as const;',
      "export const check = (data: unknown) => (data as z.infer<(typeof bankWrites)['loans.invite']>).id;",
    ],
    [`${money}/loans.test.ts`]: [
      "import { bankReads, other } from './contracts';",
      "expect(bankReads['loans.quote'].parse('1')).toBe('1');",
      "expect(bankReads['loans.own'].parse('1')).toBe('1');",
    ],
    // A review handed no answer schema reads `bankWrites['x']` itself: a read by name, kept alive while no record exists.
    [`${money}/review.test.ts`]: [
      "import { bankWriteForReview } from './contracts';",
      "const a = bankWriteForReview('loans.invite', { id: 'x' });",
      "const b = bankWriteForReview('loans.ownWrite', { id: 'x' });",
    ],
    [`${money}/quote.test.ts`]: [
      "import { bankReads, other } from './contracts';",
      "expect(bankReads['loans.quote'].parse('1')).toBe('1');",
      'expect(other).toBe(1);',
    ],
  });
  const written = new Map(readRecords(repo).map((c) => [c.file.split('/').pop(), c.src]));
  const read = (f) => written.get(f);
  assert.match(read('loans.test.ts'), /BANK_LOANS_QUOTE\.output\.parse/);
  assert.match(read('loans.test.ts'), /bankReads\['loans\.own'\]/, 'a call with no record keeps its hand read');
  assert.match(read('loans.test.ts'), /import \{ BANK_LOANS_QUOTE \} from '@intafaced\/contracts\/bank-loans-procedures';/);
  assert.match(read('quote.test.ts'), /^import \{ other \} from '\.\/contracts';$/m, 'a map the file no longer reads leaves its import');
  assert.match(read('contracts.ts'), /z\.infer<\(typeof BANK_LOANS_INVITE\)\['output'\]>/);
  assert.match(read('review.test.ts'), /bankWriteForReview\('loans\.invite', \{ id: 'x' \}, BANK_LOANS_INVITE\.output\)/);
  assert.match(
    read('review.test.ts'),
    /bankWriteForReview\('loans\.ownWrite', \{ id: 'x' \}\);/,
    'no record: the review keeps its default',
  );
  for (const f of ['loans.test.ts', 'quote.test.ts', 'contracts.ts', 'review.test.ts']) forget(join(repo, money, f));
  assert.deepEqual(
    deadHandSchemas(repo).map((h) => h.name),
    ['loans.quote', 'loans.invite'],
    'the copies nothing else names are dead; the one with no record is not',
  );
});

test('a wrapper that sends the call name it is handed, or a spec whose procedure it sends, is a site per caller string, moved whole; a near shape stays, named', async () => {
  const { callText } = await import('./index.mjs');
  const { wrapperIn } = await import('./wrapper.mjs');
  const repo = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-wrapper-')));
  mkdirSync(join(repo, 'apps/customer/src/shared'), { recursive: true });
  writeFileSync(join(repo, 'apps/customer/src/shared/api.ts'), 'export const callAs = () => undefined;\n');
  const file = join(repo, 'apps/customer/src/contacts.ts');
  writeFileSync(
    file,
    [
      // A parameter wrapper, its callers in its file and, exported, in another.
      'async function change(api: any, procedure: string, input: unknown) {',
      "  return api.mutate('identity', procedure, input, s);",
      '}',
      "export const add = (api: any) => change(api, 'contacts.add', { to: 'x' });",
      "export const remove = (api: any) => change(api, 'contacts.remove', {});",
      "export const read = (api: any, procedure: string) => api.query('identity', procedure, undefined, s, { signal });",
      // A spec whose field one function sends, each object of it naming its call.
      "type Change = { procedure: 'keys.add' | 'keys.revoke'; body: object };",
      "const send = (api: any, change: Change) => api.mutate('identity', change.procedure, change.body, s);",
      "export const addKey = (api: any) => send(api, { procedure: 'keys.add', body: {} });",
      "export const revokeKey = (api: any) => send(api, { procedure: 'keys.revoke', body: {} });",
      '',
    ].join('\n'),
  );
  writeFileSync(
    join(repo, 'apps/customer/src/page.ts'),
    "import { read } from './contacts';\nexport const view = (api: any) => read(api, 'contacts.list');\n",
  );
  // The near cases, each in its own file.
  const near = {
    // compares its name: the record would not equal the string
    'compares.ts':
      "const w = (api: any, procedure: string) => (procedure === 'a.b' ? null : api.mutate('pay', procedure, {}, s));\nexport const c = (api: any) => w(api, 'a.c');",
    // handed on in what it returns: its callers are not all here
    'handed.ts':
      "export function tools(api: any) { const query = (procedure: string) => api.query('pay', procedure, undefined, s); return { query }; }",
    // its hook's holder handed on whole, to no component of the file that takes it apart
    'held-whole.ts':
      "function useChange() { const run = (procedure: string) => api.mutate('pay', procedure, {}, s); return { busy: false, run }; }\nexport function Room() { const change = useChange(); log(change); return change.run('a.b'); }",
    // a caller names the call by a variable
    'variable.ts':
      "const w = (api: any, procedure: string) => api.mutate('pay', procedure, {}, s);\nexport const c = (api: any, p: string) => w(api, p);",
    // another read of a spec's procedure
    'spec-read.ts':
      "type S = { procedure: string };\nconst go = (api: any, x: S) => api.mutate('pay', x.procedure, {}, s);\nexport const c = (api: any) => { const x = { procedure: 'a.b' }; log(x.procedure); return go(api, x); };",
  };
  for (const [f, body] of Object.entries(near)) writeFileSync(join(repo, 'apps/customer/src', f), `${body}\n`);
  // The business rooms' shape (svc-bank, weed project-state#3724): a read whose wrapper also keys its cache by the name,
  // and a write sender a hook returns, called through what holds it, in the room and in a form handed it as a prop, one
  // caller choosing between two calls by a `? :`.
  const hook = join(repo, 'apps/customer/src/hook.tsx');
  writeFileSync(
    hook,
    [
      'function useBank(procedure: string, input: unknown) {',
      "  return useResource((signal: any) => api.query('bank', procedure, input, s, { signal }), `bank:${procedure}:x`);",
      '}',
      'function useChange() {',
      "  const run = (procedure: string, body: unknown) => api.mutate('bank', procedure, body, s);",
      '  return { busy: false, run };',
      '}',
      'export function Room({ on }: { on: boolean }) {',
      "  const list = useBank('a.list', {});",
      '  const change = useChange();',
      "  void change.run('a.set', {});",
      "  void change.run(on ? 'a.on' : 'a.off', {});",
      '  return <Form change={change} busy={change.busy} />;',
      '}',
      "function Form({ change }: { change: any }) { return <b onClick={() => change.run('a.form', {})} />; }",
      '',
    ].join('\n'),
  );
  execFileSync('git', ['init', '-q'], { cwd: repo });
  execFileSync('git', ['add', '.'], { cwd: repo });
  const sites = findSites(repo);
  const row = (s) =>
    `${s.file.slice(repo.length + 1)} ${s.shape} ${s.module} ${s.path ?? '?'} ${s.wrapper ? `${s.wrapper.at}/${s.wrapper.size}` : '-'} ${s.problem ?? 'moves'}`;
  assert.deepEqual(sites.map(row).sort(), [
    'apps/customer/src/compares.ts mutate pay ? - call name passed through a wrapper: its wrapper w reads its call name for more than sending it (apps/customer/src/compares.ts:1)',
    'apps/customer/src/contacts.ts wrapper identity contacts.add 0/2 moves',
    'apps/customer/src/contacts.ts wrapper identity contacts.remove 1/2 moves',
    'apps/customer/src/contacts.ts wrapper identity keys.add 0/2 moves',
    'apps/customer/src/contacts.ts wrapper identity keys.revoke 1/2 moves',
    'apps/customer/src/handed.ts query pay ? - call name passed through a wrapper: its wrapper query takes its call name by a parameter, and apps/customer/src/handed.ts:1 hands query on rather than calling it: its hook tools is exported, and the codemod follows what it returns only in its file',
    'apps/customer/src/held-whole.ts mutate pay ? - call name passed through a wrapper: its wrapper run takes its call name by a parameter, and apps/customer/src/held-whole.ts:1 hands run on rather than calling it: apps/customer/src/held-whole.ts:2 hands change, which holds it, on whole',
    'apps/customer/src/hook.tsx wrapper bank a.form 3/4 moves',
    'apps/customer/src/hook.tsx wrapper bank a.list 0/1 moves',
    'apps/customer/src/hook.tsx wrapper bank a.off 2/4 moves',
    'apps/customer/src/hook.tsx wrapper bank a.on 1/4 moves',
    'apps/customer/src/hook.tsx wrapper bank a.set 0/4 moves',
    'apps/customer/src/page.ts wrapper identity contacts.list 0/1 moves',
    "apps/customer/src/spec-read.ts mutate pay ? - call name passed through a wrapper: apps/customer/src/spec-read.ts:3 reads a spec's procedure for more than sending it",
    'apps/customer/src/spec-read.ts procedure-prop undefined a.b - `procedure:` names its call by a string',
    'apps/customer/src/variable.ts mutate pay ? - call name passed through a wrapper: its wrapper w takes its call name by a parameter, and apps/customer/src/variable.ts:2 names its call by p, not a string',
  ]);

  // Every caller has its record: each string is its record, the name typed AppProcedure, the senders through callAs.
  const moving = sites.filter((s) => s.shape === 'wrapper');
  const name = (s) => s.path.toUpperCase().replace('.', '_');
  const changes = new Changes();
  for (const s of moving) rewriteSite(changes, s, name(s), '@intafaced/contracts/x', false);
  const planned = { hand: [], existing: [] };
  wrapperIn(changes, planned, [], () => undefined);
  assert.deepEqual(planned.hand, []);
  const out = applyEdits(load(file).src, changes.of(file).edits);
  assert.match(
    out,
    /^async function change\(api: any, procedure: AppProcedure, input: unknown\) \{\n  return callAs\(api, procedure, input, s\);/m,
  );
  assert.match(out, /change\(api, CONTACTS_ADD, \{ to: 'x' \}\);$/m);
  assert.match(out, /change\(api, CONTACTS_REMOVE, \{\}\);$/m);
  assert.match(out, /\(api: any, procedure: AppProcedure\) => callAs\(api, procedure, undefined, s, \{ signal \}\);$/m);
  assert.match(out, /^type Change = \{ procedure: AppProcedure; body: object \};$/m);
  assert.match(out, /=> callAs\(api, change\.procedure, change\.body, s\);$/m);
  assert.match(out, /send\(api, \{ procedure: KEYS_ADD, body: \{\} \}\);$/m);
  assert.deepEqual([...changes.of(file).imports.get('./shared/api')], ['callAs', 'type AppProcedure']);
  const hooked = applyEdits(load(hook).src, changes.of(hook).edits);
  assert.match(hooked, /^function useBank\(procedure: AppProcedure, input: unknown\) \{$/m);
  assert.match(hooked, /callAs\(api, procedure, input, s, \{ signal \}\), `bank:\$\{procedure\.path\}:x`\);$/m, 'the key reads the path');
  assert.match(hooked, /const run = \(procedure: AppProcedure, body: unknown\) => callAs\(api, procedure, body, s\);$/m);
  assert.match(hooked, /useBank\(A_LIST, \{\}\);$/m);
  assert.match(hooked, /change\.run\(A_SET, \{\}\);$/m);
  assert.match(hooked, /change\.run\(on \? A_ON : A_OFF, \{\}\);$/m);
  assert.match(hooked, /change\.run\(A_FORM, \{\}\)/);
  const page = applyEdits(load(join(repo, 'apps/customer/src/page.ts')).src, changes.of(join(repo, 'apps/customer/src/page.ts')).edits);
  assert.match(page, /read\(api, CONTACTS_LIST\);$/m);
  assert.equal(typeof callText, 'function');

  // One caller left: its wrapper moves none of them, each named; a record of the other kind is one left too.
  for (const [left, kindOf, why] of [
    [
      moving.filter((s) => s.path !== 'contacts.remove'),
      () => undefined,
      'another caller of its wrapper change stays, and the wrapper sends them all',
    ],
    [moving, (n) => (n === 'CONTACTS_ADD' ? 'query' : undefined), 'CONTACTS_ADD is a query, but its wrapper change sends a mutation'],
  ]) {
    const some = new Changes();
    for (const s of left) rewriteSite(some, s, name(s), '@intafaced/contracts/x', false);
    const back = { hand: [], existing: [] };
    wrapperIn(some, back, [], kindOf);
    assert.deepEqual(
      back.hand.filter((h) => h.site.wrapper.name === 'change').map((h) => `${h.site.path} ${h.why}`),
      left.filter((s) => s.wrapper.name === 'change').map((s) => `${s.path} ${why}`),
    );
    assert.ok(!some.of(file).edits.some((e) => /CONTACTS_|callAs\(api, procedure, input/.test(e.text)));
  }
});

// A wrapper that takes its call name is one site per caller, while the rule counts its sender once and a caller only
// where it names the call in a `procedure:` property. On main at a67176909 the report counted 931 sites to the rule's 928:
// RecoveryKeys.tsx (3 `procedure:` callers, +1), LostPhoneRoom.tsx and AgentAccess.tsx (3 plain-string callers each, -2).
test("the report adds a wrapper's sender the rule counts and drops the callers it does not, so its totals meet the rule", async () => {
  const { wrapperSenders } = await import('./report.mjs');
  const caller = (key, type) => ({ shape: 'wrapper', node: { type }, wrapper: { key } });
  const sites = [
    { shape: 'query', node: { type: 'CallExpression' } },
    ...['a', 'b', 'c'].map(() => caller('recovery:send', 'Property')),
    ...['a', 'b', 'c'].map(() => caller('lost-phone:change', 'CallExpression')),
    ...['a', 'b', 'c'].map(() => caller('agent-access:change', 'CallExpression')),
  ];
  assert.equal(wrapperSenders(sites), 1 - 2 - 2);
  assert.equal(wrapperSenders(sites.slice(0, 1)), 0, 'no wrapper, nothing to add');
});

// The rule counts each caller that hands a helper the call's name by a string (project-state#3841): at a wrapper's or a
// tool's caller that is a site the codemod already finds; at the helper's other callers it is one the codemod sees inside
// the helper's one sender, named `helperCallers` so the totals still meet the rule.
test("the report matches each finding at a helper's caller to the site there, and names the rest helperCallers", async () => {
  const { helperFindings, wrapperSenders } = await import('./report.mjs');
  const caller = (line) => ({ file: 'Room.tsx', line, shape: 'wrapper', node: { type: 'CallExpression' }, wrapper: { key: 'w' } });
  const sites = [{ file: 'Room.tsx', line: 1, shape: 'query', node: { type: 'CallExpression' } }, caller(5), caller(6)];
  const found = new Map([
    ['Room.tsx:5', 1],
    ['Room.tsx:9', 2],
  ]);
  const { counted, helperCallers } = helperFindings(sites, found);
  assert.deepEqual([...counted], [sites[1]]);
  assert.equal(helperCallers, 2);
  assert.equal(wrapperSenders(sites, counted), 1 + 1 - 2, 'the sender and one counted caller, over two sites');
});

test('the shared schema file reads a declaration it already holds where it stands, and imports one from another contracts file', () => {
  const dir = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-schemas-')));
  const file = join(dir, 'trade-call-schemas.ts');
  writeFileSync(file, "import { z } from 'zod';\n\nexport const decimal = z.string();\n");
  const closure = {
    fromContracts: new Map([
      ['decimal', { file: join(dir, 'trade-call-schemas.ts'), imported: 'decimal' }],
      ['orderSideSchema', { file: join(dir, 'order-enums.ts'), imported: 'orderSideSchema' }],
    ]),
    fromPackages: new Map(),
    moved: [{ text: 'export const quote = z.object({ qty: decimal, side: orderSideSchema });' }],
  };
  const out = writeSchemas({ service: 'svc-trade' }, file, closure);
  assert.doesNotMatch(out, /from '\.\/trade-call-schemas\.js'/);
  assert.match(out, /import \{ orderSideSchema \} from '\.\/order-enums\.js';/);
  assert.match(out, /export const decimal = z\.string\(\);/);
});

test('an assetId field the codemod appends to contracts starts from assetIdSchema; one the file already held stays', async () => {
  // garden/asset-id-schema refused 29 fields svc-bank's callers-only run copied as `assetId: z.string()` (weed project-state#3755).
  const { brandAssetIds, unbranded } = await import('./asset-id.mjs');
  const before = ["import { z } from 'zod';", '', 'export const old = z.object({ assetId: z.string() });', ''].join('\n');
  const after = `${before}export const fresh = z.object({ assetId: z.string().min(1).max(16), other: z.string() });\n`;
  const out = brandAssetIds(after, unbranded(before).length);
  assert.match(out, /^import \{ assetIdSchema \} from '\.\/asset-id\.js';$/m);
  assert.match(out, /old = z\.object\(\{ assetId: z\.string\(\) \}\)/, 'what the file held is left as it was');
  assert.match(out, /fresh = z\.object\(\{ assetId: assetIdSchema\.min\(1\)\.max\(16\), other: z\.string\(\) \}\)/);
  assert.equal(brandAssetIds(out, unbranded(before).length), out, 'safe to rerun');
  // A file whose own assetIdSchema is another schema keeps its fields.
  const own = "import { z } from 'zod';\nconst assetIdSchema = z.string();\nexport const a = z.object({ assetId: z.string() });\n";
  assert.equal(brandAssetIds(own), own);
});

test('the router reader follows an optional part (`...ext?.merchant`) and a property of a switch-built object (`ready ? build() : null`), and names a member it cannot read', async () => {
  const { procedures } = await import('./router.mjs');
  const dir = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-svc-')));
  mkdirSync(join(dir, 'src'), { recursive: true });
  writeFileSync(
    join(dir, 'src/portal.ts'),
    [
      'export function portalParts(deps: unknown) {',
      '  const merchant = { myAccess: p.query(h), terms: router({ accept: p.mutation(h) }) };',
      '  return { merchant, analytics: router({ fees: p.query(h) }) };',
      '}',
      '',
    ].join('\n'),
  );
  writeFileSync(
    join(dir, 'src/router.ts'),
    [
      "import { portalParts } from './portal.js';",
      'export function createSvcRouter(sql: unknown, mounts: { ops?: unknown }) {',
      '  const portal = sql ? portalParts({ sql }) : null;',
      '  return router({',
      '    merchant: router({ ...portal?.merchant, me: p.query(h) }),',
      '    ...(portal ? { merchantAnalytics: portal.analytics } : {}),',
      '    ops: mounts.ops ?? router({ note: p.query(h) }),',
      '  });',
      '}',
      '',
    ].join('\n'),
  );
  const { procedures: found, unread } = procedures(dir);
  assert.deepEqual([...found.keys()].sort(), [
    'merchant.me',
    'merchant.myAccess',
    'merchant.terms.accept',
    'merchantAnalytics.fees',
    'ops.note',
  ]);
  // `mounts.ops` is a supplied router nothing in the service builds: named, never guessed, beside the branch it reads.
  assert.deepEqual(
    unread.map((u) => `${u.path}: ${u.why}`),
    ['ops.*: MemberExpression not followed'],
  );
});

test("a screen's type error keeps its calls on their callers' own schemas before any is left by name (svc-trade, whose run left 21 of 23)", async () => {
  const { settleErrors } = await import('./run.mjs');
  const moved = [{ path: 'copy.deskStatus' }, { path: 'copy.listMyFollows' }, { path: 'bots.grid.get' }];
  // The error sits by copy.deskStatus's caller, but copy.listMyFollows' answer type causes it (CopyRoom.tsx reads both).
  const owners = new Map([['apps/customer/src/features/trade/screen/copybots/CopyRoom.tsx', new Map([['copy.deskStatus', 'TS2322']])]]);
  const keep = {};
  const skip = {};
  settleErrors(owners, moved, keep, skip);
  assert.deepEqual(Object.keys(keep), ['copy.deskStatus']);
  assert.deepEqual(skip, {}, 'the first round left the call by name, and every call that error named with it');
  settleErrors(owners, moved, keep, skip);
  assert.deepEqual(Object.keys(keep).sort(), ['bots.grid.get', 'copy.deskStatus', 'copy.listMyFollows']);
  assert.deepEqual(skip, {}, 'an error its owners being kept did not clear keeps every moved call before leaving one');
  settleErrors(owners, moved, keep, skip);
  assert.deepEqual(Object.keys(skip), ['copy.deskStatus']);
  assert.match(skip['copy.deskStatus'].why, /even through its callers' own schemas: TS2322/);
  // The service's own handler that no longer fits its record is left at once: no caller's schema mends it.
  const svcSkip = {};
  settleErrors(new Map([['services/svc-trade/src/router.ts', new Map([['bots.grid.get', 'TS2345']])]]), moved, {}, svcSkip);
  assert.match(svcSkip['bots.grid.get'].why, /handler no longer typechecks/);
});

test("a run's new type error is owned by the moved call whose caller is in its file, or in a file it reaches by imports; one with neither is owned by none", async () => {
  const { ownersOf } = await import('./run.mjs');
  const moved = [
    { path: 'copy.list', files: ['apps/customer/src/features/trade/screen/copybots/api.ts'] },
    { path: 'grid.get', files: ['apps/customer/src/features/trade/screen/copybots/GridRoom.tsx'] },
    { path: 'otc.quote', files: ['apps/customer/src/features/trade/screen/otc/data.ts'] },
  ];
  const sources = {
    'apps/customer/src/features/trade/screen/copybots/CopyRoom.tsx': "import { listCopies } from './api.js';\n",
    'apps/customer/src/shared/view-sync.ts': "import { x } from '../features/other.js';\n",
    'apps/customer/src/features/trade/screen/otc/model.test.ts': "import { quote } from './model.js';\n",
    'apps/customer/src/features/trade/screen/otc/model.ts': "import type { Quote } from './data';\n",
    'apps/customer/src/features/trade/screen/otc/data.ts': '',
    'apps/customer/src/features/trade/screen/terminal/index.tsx': "import { createRoomApi } from '../copybots/api';\n",
    'apps/customer/src/features/trade/screen/copybots/api.ts': '',
  };
  const err = (file, msg) => ({ file, key: `${file}: ${msg}`, text: `${file}(3,7): ${msg}` });
  const owners = ownersOf(
    [
      err('apps/customer/src/features/trade/screen/copybots/GridRoom.tsx', "error TS2339: Property 'exits' does not exist"),
      err('apps/customer/src/features/trade/screen/copybots/CopyRoom.tsx', 'error TS2322: Type A is not assignable to type B'),
      err('apps/customer/src/shared/view-sync.ts', 'error TS2322: Type C is not assignable to type D'),
      err('apps/customer/src/features/trade/screen/otc/model.test.ts', 'error TS2345: Argument of type E'),
      err('apps/customer/src/features/trade/screen/terminal/index.tsx', 'error TS2322: Type F'),
    ],
    moved,
    (f) => {
      if (!(f in sources)) throw new Error(`ENOENT: ${f}`);
      return sources[f];
    },
  );
  assert.deepEqual(
    [...owners.get('apps/customer/src/features/trade/screen/copybots/GridRoom.tsx')],
    [['grid.get', "error TS2339: Property 'exits' does not exist"]],
  );
  assert.deepEqual([...owners.get('apps/customer/src/features/trade/screen/copybots/CopyRoom.tsx').keys()], ['copy.list']);
  assert.equal(owners.has('apps/customer/src/shared/view-sync.ts'), false);
  // Two imports away: the test reads the model, which reads the moved file's type.
  assert.deepEqual([...owners.get('apps/customer/src/features/trade/screen/otc/model.test.ts').keys()], ['otc.quote']);
  // A folder's index.tsx resolves its imports from its own folder.
  assert.deepEqual([...owners.get('apps/customer/src/features/trade/screen/terminal/index.tsx').keys()], ['copy.list']);
});

test("a run's new type error leaves only the moved call the code around it names: in its caller's file the call it sits in, in a screen the api member it calls; with none named, every candidate", async () => {
  const { ownersOf } = await import('./run.mjs');
  const api = 'apps/customer/src/features/pay/portal/money/api.ts';
  const screen = 'apps/customer/src/features/pay/portal/money/Destinations.tsx';
  const other = 'apps/customer/src/features/pay/portal/money/Other.tsx';
  const moved = [
    { path: 'settlement.list', record: 'PAY_SETTLEMENT_LIST', files: [api] },
    { path: 'payment.list', record: 'PAY_PAYMENT_LIST', files: [api] },
    { path: 'merchant.payoutDestinations.add', record: 'PAY_MERCHANT_PAYOUT_DESTINATIONS_ADD', files: [api] },
  ];
  const sources = {
    [api]: [
      "import { PAY_SETTLEMENT_LIST, PAY_PAYMENT_LIST, PAY_MERCHANT_PAYOUT_DESTINATIONS_ADD } from '@intafaced/contracts/pay';",
      'export const moneyApi = ({ queryRecord, mutateRecord }) => ({',
      '  settlements: (merchantId, status) => queryRecord(PAY_SETTLEMENT_LIST, { merchantId, ...(status ? { status } : {}) }),',
      '  payments: async (merchantId) => {',
      '    const page = await queryRecord(PAY_PAYMENT_LIST, { merchantId });',
      '    return page;',
      '  },',
      '  destinationAdd: (input) => mutateRecord(PAY_MERCHANT_PAYOUT_DESTINATIONS_ADD, input),',
      '});',
    ].join('\n'),
    [screen]: [
      "import { moneyApi } from './api';",
      'export function Destinations({ portal, page }) {',
      '  const shown = page.items;',
      '  return <Review perform={() => portal.destinationAdd({ ref: shown })} />;',
      '}',
    ].join('\n'),
    [other]: ["import { moneyApi } from './api';", 'export const x = (page) => page.kind;'].join('\n'),
  };
  const err = (file, line, col, msg) => ({ file, key: `${file}: ${msg}`, text: `${file}(${line},${col}): ${msg}`, line, col });
  const owners = ownersOf(
    [
      err(api, 3, 80, 'error TS2345: Argument of type A'),
      err(screen, 4, 23, 'error TS2322: Type B is not assignable to type C'),
      err(other, 2, 27, 'error TS2339: Property D'),
    ],
    moved,
    (f) => {
      if (!(f in sources)) throw new Error(`ENOENT: ${f}`);
      return sources[f];
    },
  );
  // The settlements line's own call, not the two below it in the same file.
  assert.deepEqual([...owners.get(api).keys()], ['settlement.list']);
  // The screen calls portal.destinationAdd; its local `page` is not the api's local `page`.
  assert.deepEqual([...owners.get(screen).keys()], ['merchant.payoutDestinations.add']);
  // Nothing around the error names a moved call: every candidate, as before.
  assert.deepEqual([...owners.get(other).keys()], ['settlement.list', 'payment.list', 'merchant.payoutDestinations.add']);
});

test("a type error in the run's own service is owned by the record mounted around it, and one that names no record by none", async () => {
  // The failure it prevents: on 24 Nov 2026 the svc-pay run typechecked only the apps, and shipped a service whose
  // mountRecord(PAY_MERCHANT_OPS_PERMISSIONS_CATALOGUE, ...) handler no longer fit its record (#10717's first head).
  const { ownersOf } = await import('./run.mjs');
  const router = 'services/svc-pay/src/merchant-ops/router.ts';
  const audit = 'services/svc-pay/src/control/audit.ts';
  const moved = [
    { path: 'merchantOps.permissions.catalogue', record: 'PAY_MERCHANT_OPS_PERMISSIONS_CATALOGUE', files: ['apps/customer/src/a.ts'] },
    { path: 'merchantOps.team.invite', record: 'PAY_MERCHANT_OPS_TEAM_INVITE', files: ['apps/customer/src/a.ts'] },
  ];
  const sources = {
    [router]: [
      "import { PAY_MERCHANT_OPS_PERMISSIONS_CATALOGUE, PAY_MERCHANT_OPS_TEAM_INVITE } from '@intafaced/contracts/pay';",
      'export const merchantOpsRouter = router({',
      '  invite: mountRecord(PAY_MERCHANT_OPS_TEAM_INVITE, ({ input }) => invite(input), payRefusal),',
      '  catalogue: mountRecord(',
      '    PAY_MERCHANT_OPS_PERMISSIONS_CATALOGUE,',
      '    ({ ctx }) => catalogue(ctx),',
      '    payRefusal,',
      '  ),',
      '  other: memberRead.query(() => 1),',
      '});',
    ].join('\n'),
    [audit]: ['export const list = (rows) => rows.map((row) => ({ before: row.before }));'].join('\n'),
  };
  const err = (file, line, col, msg) => ({ file, key: `${file}: ${msg}`, text: `${file}(${line},${col}): ${msg}`, line, col });
  const owners = ownersOf(
    [
      err(router, 6, 5, 'error TS2769: No overload matches this call.'),
      err(router, 9, 10, 'error TS2322: Type A'),
      err(audit, 1, 50, 'error TS2719: Type B'),
    ],
    moved,
    (f) => {
      if (!(f in sources)) throw new Error(`ENOENT: ${f}`);
      return sources[f];
    },
  );
  // Only the record whose mount the error sits in; the error outside any mount, and the one in audit.ts, are nobody's.
  assert.deepEqual([...owners.get(router).keys()], ['merchantOps.permissions.catalogue']);
  assert.equal(owners.has(audit), false);
});

test('a credential-named uuid field is sampled as the nil uuid, which carries nothing (the secret scan lets only it through, under `token`, in a record schema); any other uuid keeps its own', async () => {
  const { z } = await contractsZod();
  assert.match(
    samplesFor({ name: 'identity.affiliates.redeem', path: 'p', input: z.object({ token: z.string().uuid() }) }),
    /"token":"00000000-0000-0000-0000-000000000000"/,
  );
  assert.match(
    samplesFor({ name: 'identity.affiliates.shareHits', path: 'p', input: z.object({ token: z.string().guid() }) }),
    /"token":"0{8}-0{4}-0{4}-0{4}-0{12}"/,
  );
  assert.match(
    samplesFor({ name: 'x.get', path: 'p', input: z.object({ id: z.string().uuid() }) }),
    /"id":"11111111-1111-4111-8111-111111111111"/,
  );
});

test("a credential-named field with a fixed-length pattern gets a placeholder padded to the pattern's length (svc-identity's 43-character selfie handoff token)", async () => {
  const { z } = await contractsZod();
  const text = samplesFor({
    name: 'identity.kyc.selfie.handoff.check',
    path: 'p',
    input: z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }).strict(),
  });
  assert.match(text, new RegExp(`"token":"placeholder${'x'.repeat(32)}"`));
});

test('a string field a refine narrows is tried with every candidate, past the first few (an exact instant, svc-identity developerKeys.setExpiry)', async () => {
  const { z } = await contractsZod();
  const exact = (v) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v) && new Date(v).toISOString() === v;
  const input = z.object({ keyId: z.string().guid(), expiresAt: z.string().refine(exact, 'ISO instant') }).strict();
  assert.match(samplesFor({ name: 'identity.developerKeys.setExpiry', path: 'p', input }), /"expiresAt":"2026-01-01T00:00:00.000Z"/);
});

test("portable: a refine in a shape built from spread key lists and a keyed map (`Object.fromEntries([...A, ...B].map((k) => [k, MAP[k].nullable()]))`) is followed to the map's own schema", async () => {
  const { plan } = await import('./portable.mjs');
  const dir = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-portable-')));
  writeFileSync(
    join(dir, 'details.ts'),
    [
      "import { z } from 'zod';",
      "const PROTECTED = ['dateOfBirth'] as const;",
      "const OPEN = ['city'] as const;",
      'const KEYS = [...PROTECTED, ...OPEN] as const;',
      "const birthDate = z.string().refine((v) => v >= '1900-01-01', 'a real date of birth');",
      'const values = { dateOfBirth: birthDate, city: z.string() } as const;',
      'export const detailsSchema = z.object(Object.fromEntries(KEYS.map((key) => [key, values[key].nullable()])) as { dateOfBirth: z.ZodNullable<typeof birthDate>; city: z.ZodNullable<z.ZodString> }).strict();',
      '',
    ].join('\n'),
  );
  const record = join(dir, 'details-procedures.ts');
  writeFileSync(
    record,
    [
      "import { detailsSchema } from './details.js';",
      "export const R = defineProcedure({ name: 'x.details', input: NO_INPUT, output: detailsSchema.partial(), samples: [] });",
      '',
    ].join('\n'),
  );
  const refine = '(.refine/.superRefine (a TypeScript predicate the export drops))';
  const { edits, left } = plan(
    { details: `x.details.output cannot be exported without losing meaning: x.details.output.dateOfBirth ${refine}` },
    [record],
  );
  assert.deepEqual(left, []);
  assert.deepEqual(
    [...edits.get(record).edits.values()].map((e) => e.text),
    [', outputChecks: { birth_date_holds: { at: "output.dateOfBirth", says: "a real date of birth" } }'],
  );
});

test("a caller's schema that names fewer fields than the answer keeps it (callAs), else stays by name", async () => {
  const { fieldsOf, droppedFields } = await import('./narrow.mjs');
  const { keepNarrowing } = await import('./index.mjs');
  const root = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-narrow-')));
  const dir = join(root, 'apps/customer/src/features/session');
  mkdirSync(dir, { recursive: true });
  // The past mistake (identity's auth.refresh): the page's session schema drops the refresh token the router answers with.
  const router = join(root, 'router.ts');
  writeFileSync(
    router,
    [
      "import { z } from 'zod';",
      'const base = z.object({ accessToken: z.string(), expiresAt: z.string() });',
      'export const sessionOutput = base.extend({ refreshToken: z.string().optional(), userId: z.string() }).strict();',
      'export const wide = z.object({ a: z.string() }).passthrough();',
    ].join('\n'),
  );
  const caller = join(dir, 'restore.ts');
  writeFileSync(
    caller,
    [
      "import { z } from 'zod';",
      'const sessionSchema = z.object({ accessToken: z.string(), expiresAt: z.string(), userId: z.string() });',
      'const whole = z.object({ accessToken: z.string(), expiresAt: z.string(), userId: z.string(), refreshToken: z.string().optional() });',
      "export const a = () => api.mutate('identity', 'auth.refresh', {}, sessionSchema);",
      "export const b = () => api.mutate('identity', 'auth.refresh', {}, whole);",
      "export const c = () => founderCall(x, 'identity', 'auth.refresh', {}, parse(sessionSchema));",
    ].join('\n'),
  );
  const r = load(router);
  const c = load(caller);
  const out = r.program.body[2].declaration.declarations[0].init;
  const decl = (i) => c.program.body[i].declarations[0].init;
  assert.deepEqual(fieldsOf(r, out), ['accessToken', 'expiresAt', 'refreshToken', 'userId']);
  assert.equal(fieldsOf(r, r.program.body[3].declaration.declarations[0].init), undefined, 'passthrough keeps every field: unknown');
  assert.deepEqual(droppedFields(c, decl(1), r, out), ['refreshToken']);
  assert.deepEqual(droppedFields(c, decl(2), r, out), []);

  const callOf = (i) => c.program.body[i].declaration.declarations[0].init.body;
  const site = (i, shape) => ({ file: caller, shape, node: callOf(i), path: 'auth.refresh' });
  const narrow = site(3, 'mutate');
  const same = site(4, 'mutate');
  const hand = [];
  const kept = keepNarrowing([narrow, same], [r, out], hand);
  assert.deepEqual(kept, [narrow, same]);
  assert.equal(narrow.checked, 'sessionSchema', 'the narrowing caller reads through its own schema');
  assert.equal(same.checked, undefined, 'a caller that names every field takes the record as it is');
  assert.deepEqual(hand, []);

  // Outside the customer app there is no callAs: the call stays by name, naming what it drops.
  const adminFile = join(root, 'apps/admin/src/x.ts');
  mkdirSync(dirname(adminFile), { recursive: true });
  writeFileSync(adminFile, readFileSync(caller, 'utf8'));
  const a = load(adminFile);
  const adminSite = {
    file: adminFile,
    shape: 'mutate',
    node: a.program.body[3].declaration.declarations[0].init.body,
    path: 'auth.refresh',
  };
  const left = [];
  assert.equal(keepNarrowing([adminSite], [r, out], left).length, 0);
  assert.match(left[0].why, /drops refreshToken from the answer/);
});

test('an answer schema imported, or re-exported, from another file is read by its fields', async () => {
  const { fieldsOf } = await import('./narrow.mjs');
  const root = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-narrow-import-')));
  writeFileSync(
    join(root, 'schemas.ts'),
    "import { z } from 'zod';\nexport const sessionOutput = z.object({ accessToken: z.string(), refreshToken: z.string() });\n",
  );
  writeFileSync(join(root, 'index.ts'), "export { sessionOutput } from './schemas';\n");
  writeFileSync(join(root, 'router.ts'), "import { sessionOutput } from './index';\nexport const out = sessionOutput.strict();\n");
  const r = load(join(root, 'router.ts'));
  assert.deepEqual(fieldsOf(r, r.program.body[1].declaration.declarations[0].init), ['accessToken', 'refreshToken']);
});

test('a founder call whose answer goes to .safeParse() is read softly: it stays by name', async () => {
  const { softlyParsed } = await import('./narrow.mjs');
  const root = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-soft-')));
  const file = join(root, 'founder-session.ts');
  // The past mistake (admin's staffTestStatus): an answer it can't read is "not staff" (403), a record call's is a 502.
  writeFileSync(
    file,
    [
      'export async function a() { return schema.safeParse(await founderEdgeCall(c, "identity", "staffTestStatus", "GET", {}, t)); }',
      'export async function b() { const raw = await founderEdgeCall(c, "identity", "x", "GET", {}, t); return schema.safeParse(raw); }',
      'export async function d() { return schema.parse(await founderEdgeCall(c, "identity", "y", "GET", {}, t)); }',
    ].join('\n'),
  );
  const p = load(file);
  const calls = [];
  for (const stmt of p.program.body)
    (function find(n) {
      if (!n || typeof n !== 'object') return;
      if (n.type === 'CallExpression' && n.callee.name === 'founderEdgeCall') calls.push(n);
      for (const k of Object.keys(n)) if (k !== 'parent') (Array.isArray(n[k]) ? n[k] : [n[k]]).forEach(find);
    })(stmt);
  assert.deepEqual(
    calls.map((c) => softlyParsed(p, c)),
    [true, true, false],
  );
});

test('a const with only query that the test hands on as `api` (a mocked useSession) gets a call too', () => {
  const dir = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-')));
  const file = join(dir, 'm.test.tsx');
  // The past miss (identity's membership.offer): `useSession: () => ({ userId, api })`, the double a const of its own.
  writeFileSync(
    file,
    [
      'const api = { query: async () => 1 };',
      'const other = { query: async () => 2 };',
      "vi.mock('../session/session', () => ({ useSession: () => ({ userId: USER, api }) }));",
      '',
    ].join('\n'),
  );
  assert.equal(doublesIn(file).out.length, 1, 'only the const handed on as api');
});

test("a desk read imports readOf from its one home, never from the ops desk's server-only entry", async () => {
  const { deskReadSite } = await import('./sites.mjs');
  const root = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-desk-read-')));
  const dir = join(root, 'apps/admin/src/lib/account-search');
  mkdirSync(dir, { recursive: true });
  // The past mistake (admin's account search): `import type { ReadSpec } from '@/lib/ops-desk'`, read by a client
  // component; a run that imported `readOf` from there pulled `import 'server-only'` into the browser bundle.
  const f = join(dir, 'search.ts');
  writeFileSync(
    f,
    "import type { ReadSpec } from '@/lib/ops-desk';\nexport const s: ReadSpec = { module: 'identity', procedure: 'accountDirectory.search' };\n",
  );
  const [site] = deskReadSite(load(f));
  assert.equal(site.problem, undefined);
  assert.equal(site.helperFrom, '@/lib/desk-read');
});

test('report --service: only the services it names, in order; an unknown or missing name is refused, naming the rest', async () => {
  const { chosen } = await import('./report.mjs');
  const all = ['svc-a', 'svc-b', 'svc-c'];
  assert.deepEqual(chosen(all, []), { rows: all });
  assert.deepEqual(chosen(all, ['--service', 'svc-c,svc-a']), { rows: ['svc-a', 'svc-c'], only: ['svc-c', 'svc-a'] });
  assert.match(chosen(all, ['--service', 'svc-a,svc-x']).error, /names from: svc-a, svc-b, svc-c \(not: svc-x\)/);
  assert.match(chosen(all, ['--service']).error, /not: none given/);
});

test('portable: follows z.lazy(() => schema) and a single-return helper function returning a refined schema', async () => {
  const { plan } = await import('./portable.mjs');
  const dir = removedAtExit(mkdtempSync(join(tmpdir(), 'call-records-portable-lazy-helper-')));
  writeFileSync(
    join(dir, 'schemas.ts'),
    [
      "import { z } from 'zod';",
      'function unique<T extends z.ZodTypeAny>(s: T, max: number) {',
      "  return z.array(s).min(1).max(max).refine((v) => new Set(v).size === v.length, 'Duplicate selections are not allowed');",
      '}',
      'const innerSchema = z.object({',
      "  tierId: z.string().refine((t) => t !== 'regular', 'a pass grants a tier above regular').nullable(),",
      '});',
      'export const outSchema = z.object({',
      '  pending: z.lazy(() => innerSchema).nullable().default(null),',
      "  interests: unique(z.enum(['a', 'b']), 2),",
      "  markets: unique(z.enum(['spot', 'perp']), 2),",
      '});',
      '',
    ].join('\n'),
  );
  const record = join(dir, 'r-procedures.ts');
  writeFileSync(
    record,
    [
      "import { outSchema } from './schemas.js';",
      "export const R = defineProcedure({ name: 'x.get', input: NO_INPUT, output: outSchema, samples: [] });",
      '',
    ].join('\n'),
  );
  const refine = '(.refine/.superRefine (a TypeScript predicate the export drops))';
  const why =
    `x.get.output cannot be exported without losing meaning: ` +
    `x.get.output.pending.tierId ${refine}; x.get.output.interests ${refine}; x.get.output.markets ${refine}`;
  const { edits, left } = plan({ get: why }, [record]);
  assert.deepEqual(left, []);
  const inserted = [...edits.get(record).edits.values()].map((e) => e.text).join('');
  assert.match(inserted, /tier_id_holds: \{ at: "output\.pending\.tierId", says: "a pass grants a tier above regular" \}/);
  assert.match(
    inserted,
    /unique_holds: \{ at: \["output\.interests", "output\.markets"\], says: "Duplicate selections are not allowed" \}/,
  );
});

test('samples: distinct uuids, prefixed regex, multi-nullable object, duplicate array refusal, and optional pair refusal', async () => {
  const { z } = await contractsZod();
  const distinct = samplesFor({
    name: 'ops.merge',
    path: 'ops.merge',
    input: z
      .object({ sourceId: z.string().uuid(), targetId: z.string().uuid() })
      .refine((v) => v.sourceId !== v.targetId, 'Choose two distinct contacts'),
    checks: { merge_holds: { at: 'input', says: 'Choose two distinct contacts' } },
  });
  assert.match(distinct, /"verdict": 'accept'|verdict: 'accept'/);
  assert.match(distinct, /by: 'merge_holds'/);

  const prefixed = samplesFor({
    name: 'ops.save',
    path: 'ops.save',
    input: z.object({ id: z.string().regex(/^announcement:[0-9a-f]{16,64}$/), snapshot: z.string().regex(/^[a-f0-9]{64}$/) }),
  });
  assert.match(prefixed, /"id":"announcement:[0-9a-f]{16}"/);
  assert.match(prefixed, /"snapshot":"[a-f0-9]{64}"/);
  // A `key` business key gets the one value tooling/ci/secret-scan.mjs reads as empty: its prefix and one digit repeated.
  const businessKey = samplesFor({
    name: 'ops.announcements.save',
    path: 'announcements.save',
    input: z.object({ key: z.string().regex(/^announcement:[0-9a-f]{16,64}$/) }),
  });
  assert.match(businessKey, /"key":"announcement:0{16}"/);
  // A credential-named field whose pattern cannot carry a self-declaring placeholder or that empty form gets no sample,
  // so the codemod never writes a literal that trips the secret scan.
  for (const [field, pattern] of [
    ['key', /^[0-9a-f]{64}$/],
    ['secret', /^announcement:[0-9a-f]{16,64}$/],
    ['key', /^correct-horse-battery-staple-more-words:[0-9a-f]{8}$/],
  ])
    assert.throws(
      () =>
        samplesFor({
          name: 'ops.announcements.save',
          path: 'announcements.save',
          input: z.object({ [field]: z.string().regex(pattern) }),
        }),
      /no accepted input found/,
    );

  const multiNullable = samplesFor({
    name: 'ops.stage',
    path: 'ops.stage',
    input: z
      .object({
        stage: z.enum(['new', 'closed']),
        disposition: z.enum(['won', 'lost']).nullable(),
        evidence: z.string().min(1).nullable(),
        nextAction: z.object({ note: z.string().min(1) }).nullable(),
      })
      .superRefine((v, ctx) => {
        const closed = v.stage === 'closed';
        const closingPresent = v.disposition !== null && v.evidence !== null;
        if (closed ? !closingPresent : v.disposition !== null || v.evidence !== null)
          ctx.addIssue({ code: 'custom', message: 'Closing facts must match the stage' });
        if (closed ? v.nextAction !== null : v.nextAction === null)
          ctx.addIssue({ code: 'custom', message: 'Next action must match the stage' });
      }),
    checks: { stage_holds: { at: 'input', says: 'Closing facts must match the stage; Next action must match the stage' } },
  });
  assert.match(multiNullable, /"disposition":null,"evidence":null/);
  assert.match(multiNullable, /by: 'stage_holds'/);

  const uniqueArray = samplesFor({
    name: 'ops.codes',
    path: 'ops.codes',
    input: z.object({
      codes: z
        .array(z.string().regex(/^[a-z][a-z0-9_]*$/))
        .min(1)
        .refine((xs) => new Set(xs).size === xs.length, 'reason codes must be unique'),
    }),
    checks: { codes_holds: { at: 'input.codes', says: 'reason codes must be unique' } },
  });
  assert.match(uniqueArray, /by: 'codes_holds', input: \{"codes":\["([^"]+)","\1"\]\}/);

  const optionalInterval = samplesFor({
    name: 'ops.metrics',
    path: 'ops.metrics',
    input: z
      .object({
        tag: z
          .string()
          .regex(/^tag:[a-z]{8}$/)
          .optional(),
        from: z.string().datetime({ offset: true }).optional(),
        before: z.string().datetime({ offset: true }).optional(),
      })
      .superRefine((v, ctx) => {
        if (v.from && v.before && Date.parse(v.from) >= Date.parse(v.before))
          ctx.addIssue({ code: 'custom', message: 'Capture interval must be increasing' });
      }),
    checks: { metrics_holds: { at: 'input', says: 'Capture interval must be increasing' } },
  });
  assert.match(optionalInterval, /by: 'metrics_holds'/);

  const nestedOptional = samplesFor({
    name: 'campaigns.create',
    path: 'campaigns.create',
    input: z.object({
      name: z.string().min(1),
      trialPass: z
        .object({
          tierId: z
            .string()
            .regex(/^[A-Za-z0-9_.-]{1,64}$/)
            .refine((t) => t !== 'regular', 'a pass grants a tier above regular')
            .nullable(),
          seconds: z.number().int().min(60).nullable(),
        })
        .nullish(),
    }),
    checks: { tier_id_holds: { at: 'input.trialPass.tierId', says: 'a pass grants a tier above regular' } },
  });
  assert.match(nestedOptional, /by: 'tier_id_holds', input: .*"tierId":"regular"/);
});

test('ownersOf: a screen calling createRoomApi whose error names one method leaves only that method, not every method of the factory', async () => {
  const { ownersOf } = await import('./run.mjs');
  const api = 'apps/customer/src/features/trade/screen/rooms/api.ts';
  const screen = 'apps/customer/src/features/trade/screen/rooms/QuoteDesk.tsx';
  const moved = [
    { path: 'otc.deskStatus', record: 'TRADE_OTC_DESK_STATUS', files: [api] },
    { path: 'rfq.quote', record: 'TRADE_RFQ_QUOTE', files: [api] },
    { path: 'rfq.board', record: 'TRADE_RFQ_BOARD', files: [api] },
  ];
  const sources = {
    [api]: [
      "import { TRADE_OTC_DESK_STATUS, TRADE_RFQ_QUOTE, TRADE_RFQ_BOARD } from '@intafaced/contracts/trade';",
      'export function createRoomApi(api) {',
      '  return {',
      '    deskStatus: () => api.call(TRADE_OTC_DESK_STATUS, undefined),',
      '    rfqQuote: (input) => api.call(TRADE_RFQ_QUOTE, input),',
      '    rfqBoard: (w) => api.call(TRADE_RFQ_BOARD, w),',
      '  };',
      '}',
    ].join('\n'),
    [screen]: [
      "import { createRoomApi } from './api';",
      'export async function QuoteDesk({ transport }) {',
      '  const room = createRoomApi(transport);',
      '  const r = await room.rfqQuote({ side: "buy" });',
      '  return renderQuote(r.data);',
      '}',
    ].join('\n'),
  };
  const err = {
    file: screen,
    key: `${screen}: error TS2345: Argument of type A`,
    text: `${screen}(5,22): error TS2345: Argument of type A`,
    line: 5,
    col: 22,
  };
  const owners = ownersOf([err], moved, (f) => {
    if (!(f in sources)) throw new Error(`ENOENT: ${f}`);
    return sources[f];
  });
  assert.deepEqual([...owners.get(screen).keys()], ['rfq.quote']);
});

test("samples: a digit pattern (`^\\d{6}$`, an alternation's first branch) and a refine wanting one optional field each get an accepted input", async () => {
  const { z } = await contractsZod();
  // svc-identity's auth.confirmEmailCode and totp.confirm: a six-digit code the class-only pattern sampler never wrote.
  const code = samplesFor({
    name: 'identity.auth.confirmEmailCode',
    path: 'p',
    input: z.object({
      code: z
        .string()
        .trim()
        .regex(/^\d{6}$/),
    }),
  });
  assert.match(code, /verdict: 'accept', input: \{"code":"000000"\}/);
  const either = samplesFor({ name: 'x.either', path: 'p', input: z.object({ c: z.string().regex(/^(\d{6}|[0-9A-F]{5}-[0-9A-F]{5})$/) }) });
  assert.match(either, /"c":"000000"/);
  // svc-identity's stepUp.complete: exactly one of its optional factors, so `{ challengeId }` alone is refused.
  const one = samplesFor({
    name: 'identity.stepUp.complete',
    path: 'p',
    input: z
      .object({
        challengeId: z.string().guid(),
        totpCode: z
          .string()
          .regex(/^\d{6}$/)
          .optional(),
        recoveryCode: z.string().min(6).optional(),
      })
      .strict()
      .refine((v) => [v.totpCode, v.recoveryCode].filter(Boolean).length === 1),
  });
  assert.match(one, /verdict: 'accept', input: \{"challengeId":"[0-9a-f-]{36}","totpCode":"000000"\}/);
});

test("portable: a required z.unknown()'s replacement refuses an absent key in z.unknown()'s own words, and exports as any JSON", async () => {
  const { z } = await contractsZod();
  // svc-identity's preferences.set: `{}` was answered 400 with `expected nonoptional` for `value`; z.json() alone says
  // `invalid_union` there, which the wire replay reads as a changed body.
  const was = z.object({ namespace: z.string(), value: z.unknown() }).strict();
  const now = z.object({ namespace: z.string(), value: z.json().optional().nonoptional() }).strict();
  for (const input of [{}, { namespace: 'x' }, { namespace: 'x', value: null }, { namespace: 'x', value: { a: [1] } }])
    assert.deepEqual(now.safeParse(input).error?.issues, was.safeParse(input).error?.issues, JSON.stringify(input));
  const json = z.toJSONSchema(now, { io: 'input' });
  assert.deepEqual(json.required, ['namespace', 'value']);
});

test('a nested object whose refine wants one of its optional fields is tried with each set (svc-identity accountControls.detailsEdit `changes`)', async () => {
  const { z } = await contractsZod();
  const changes = z
    .object({ legalName: z.string().min(1).nullable(), city: z.string().nullable() })
    .partial()
    .strict()
    .refine((c) => Object.keys(c).length > 0, 'at least one detail');
  const text = samplesFor({
    name: 'identity.accountControls.detailsEdit',
    path: 'p',
    input: z.object({ reason: z.string(), changes }).strict(),
  });
  assert.match(text, /"changes":\{"legalName":"USDC"\}/);
});

test('an input any JSON value fits is refused only when sent with none (svc-identity staff.invite, whose handler reads the body itself)', async () => {
  const { z } = await contractsZod();
  assert.match(samplesFor({ name: 'identity.staff.invite', path: 'p', input: z.json() }), /\{ verdict: 'refuse' \}\]$/);
  assert.throws(() => samplesFor({ name: 'x.any', path: 'p', input: z.unknown() }), /no refused input among/);
});

test("an input check on a pattern-checked field is refused alone by the pattern's plainest match (a date of birth's `0000-00-00`)", async () => {
  const { z } = await contractsZod();
  const birth = z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .refine((v) => v >= '1900-01-01', 'a real date of birth');
  const input = z.object({ changes: z.object({ legalName: z.string(), dateOfBirth: birth.nullable() }).partial().strict() }).strict();
  const text = samplesFor({
    name: 'x.edit',
    path: 'p',
    input,
    checks: { birth_holds: { at: 'input.changes.dateOfBirth', says: 'a real date of birth' } },
  });
  assert.match(text, /by: 'birth_holds', input: \{"changes":\{[^}]*"dateOfBirth":"0000-00-00"\}\}/);
});
