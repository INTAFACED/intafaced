#!/usr/bin/env node
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, posix } from 'node:path';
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

const HOST_LINE = "const HOST = 'api.hyperliquid.xyz';";
const PEOPLE = /\busers?\b|\bvault/i;
/**
 * The three packages that reach the real exchange, each only to read, and in each the one file that names it. The first reads prices for our
 * servers and never names an account (project-state#5356). The second reads a public account in the visitor's own browser, and only the page
 * without an account of ours may load it: the app that can sign never holds a line to the real exchange (project-state#5318). So nobody
 * else loads a file of that page either, or the reader would come along behind it: `named` finds a path into its folder, and `entry` is the
 * one file that opens it. The third reads the public account that somebody wants to have as play money, and only the play-money exchange
 * may load it (project-state decision PR #5606). `also` is the one file outside that page that may open the second one: the look of the
 * Raycast extension at the address its person pasted, which the owner allowed (project-state decision PR #5709). It may load the
 * two files named there and no other, and `checkAsker` holds what the extension around it may do.
 */
const READERS = [
  {
    root: 'packages/market-reader/',
    imports: ['@intafaced/venue-hyperliquid/public-wire', '@intafaced/ledger-client/money'],
    lines: [HOST_LINE, '`https://${HOST}/info`', '`wss://${HOST}/ws`'],
    never: PEOPLE,
    only: null,
  },
  {
    root: 'packages/account-reader/',
    imports: ['@intafaced/venue-hyperliquid/wire-json', '@intafaced/ledger-client/money'],
    lines: [HOST_LINE, '`wss://${HOST}/ws`'],
    never: null,
    only: { folder: 'apps/customer/src/next/public/', named: /\bnext\/public\//, entry: 'apps/customer/walk-away.html' },
    also: {
      file: 'apps/raycast/src/look.ts',
      paths: ['apps/customer/src/next/public/exchange/', 'apps/customer/src/next/public/live/'],
    },
  },
  {
    root: 'packages/address-reader/',
    imports: ['@intafaced/venue-hyperliquid/wire-json', '@intafaced/ledger-client/money'],
    lines: [HOST_LINE, '`https://${HOST}/info`', '`wss://${HOST}/ws`'],
    never: null,
    only: { folder: 'packages/venue-practice/src/', named: null, entry: null },
  },
].map((reader) => ({ ...reader, name: reader.root.split('/')[1], door: `${reader.root}src/door.ts` }));
const readerOf = (rel) => READERS.find(({ root }) => rel.startsWith(root));
const READER_DEPS = {
  dependencies: ['@intafaced/ledger-client', '@intafaced/venue-hyperliquid'],
  devDependencies: ['@types/node', 'rimraf', 'vitest'],
};

const NAMED_ROOTS = ['apps', 'services', 'packages', 'crates', 'tooling', '.github'];
const NAMED_SKIP = new Set(['node_modules', 'dist', '.next', '.turbo', 'coverage', 'target', '.git']);
const NAMED = /(?:\.(?:[cm]?[jt]sx?|rs|json|ya?ml|toml|sh|py|html)|^\.env.*|^Dockerfile.*)$/;

/** Drops whole comments only, so an address after `${scheme}//` stays. */
const withoutComments = (text) =>
  text
    .replace(/(^|\s)\/\*[\s\S]*?\*\//g, '$1')
    .replace(/^\s*(?:\/\/|#(?!\[)).*$/gm, '')
    .replace(/\s\/\/\s.*$/gm, '');

/** Reads escapes, and puts strings that code joins back together. */
const joined = (code) =>
  code
    .replace(/\\u\{([0-9a-f]+)\}|\\u([0-9a-f]{4})|\\x([0-9a-f]{2})|%([2-7][0-9a-f])/gi, (_, a, b, c, d) =>
      String.fromCodePoint(Math.min(parseInt(a ?? b ?? c ?? d, 16), 0x10ffff)),
    )
    .replace(/\$\{\s*(['"`])([^'"`]*)\1\s*\}/g, '$2')
    .replace(/['"`]\s*\+\s*['"`]/g, '')
    .replace(/['"`]\s*,\s*['"`]/g, '.');

/** Where a file names the real exchange, or puts its address together. */
export function namesRealExchange(text) {
  const code = joined(withoutComments(text));
  const out = [];
  if (/hyperliquid\.{1,3}xyz/i.test(code)) out.push('names the real exchange');
  if (/['"`}]\.xyz\b|hyperliquid\.?(?:['"`]\s*\+|\$\{)/i.test(code)) out.push('puts an exchange address together from pieces');
  if (/\b(?:replace|replaceAll|split)\s*\(\s*['"`/][^,)\n]{0,40}testnet/.test(code)) out.push('takes "testnet" out of an address');
  if ([...code.matchAll(SPECIFIERS)].some(([, , spec]) => spec === '@nktkas/hyperliquid'))
    out.push('loads a client that knows the real address by itself');
  return out;
}

const SPECIFIERS = /\b(?:from|import|require)\s*\(?\s*(['"`])([^'"`]+)\1/g;
const HIDDEN_LOAD = /\b(?:import|require)\s*\(\s*(?!['"])|\bcreateRequire\b|\bgetBuiltinModule\b|\beval\s*\(|\bnew\s+Function\b/;
const SIGNS = /\bsign(?!al)|[a-z_]Sign(?!al)|SIGN(?!AL)/;
const ORDERS =
  /\/exchange\b|private_?key|approve_?agent|mnemonic|secp256k1|keccak|msgpack|\bcrypto\b|\bnonces?\b|\bactions?\b|\bprocess\s*\.\s*env/i;
const NETWORK = /(?<![.\w])fetch\s*\(|globalThis\s*(?:\.\s*fetch|\[)|\bWebSocket\b|\bXMLHttpRequest\b|\bEventSource\b|\b(?:https?|wss?):/;

/** A reader's code may only read: what it loads is a closed list, and only its door opens a connection. */
export function checkReader(text, rel) {
  const { imports, lines, never, door } = readerOf(rel);
  const code = withoutComments(text);
  const out = [];
  for (const [, , spec] of code.matchAll(SPECIFIERS)) {
    if (imports.includes(spec) || (/^\.\/[\w./-]+$/.test(spec) && !spec.includes('..'))) continue;
    out.push(`loads ${spec}, which is not on its list`);
  }
  if (HIDDEN_LOAD.test(code)) out.push('loads a module by a name the scan cannot read');
  const word = joined(code).match(SIGNS) ?? joined(code).match(ORDERS) ?? (never && joined(code).match(never));
  if (word) out.push(`names ${word[0]}, and the reader can only read`);
  if (rel === door) {
    const rest = lines.reduce((left, line) => left.replace(line, () => ''), code);
    if (/\bHOST\b|hyperliquid\.xyz|\b(?:https?|wss?):/i.test(joined(rest)))
      out.push('reaches more than its fixed addresses at the one fixed host');
  } else if (NETWORK.test(joined(code))) out.push(`opens a connection outside ${door}`);
  return out;
}

/** Types are gone when the code is built, so whoever takes only them loads nothing. */
const ONLY_TYPES = /\b(?:import|export)\s+type\s+(?:\{[^}]*\}|\*\s+as\s+\w+)\s+from\s*['"]@intafaced\/[a-z-]+['"]/g;
/** Every string of a file, as the path it would lead to from there. Two that code joins count as one as well. */
const pathsIn = (code, rel) =>
  [...`${code}\n${joined(code)}`.matchAll(/['"`=]([^'"`\s>?#]+)/g)].map(
    ([, path]) => `${posix.normalize(path.startsWith('.') ? posix.join(posix.dirname(rel), path) : path)}/`,
  );
/**
 * Everybody else goes through a reader's one entry, and a reader of accounts belongs to one folder alone. This names the line at
 * fault early. What can't be read here, `noAccountReader` in the app's build settings still finds: it asks the build which files it took.
 */
export function checkReaderUse(text, rel) {
  if (!/reader|public|\\[xu]|['"`]\s*\+/.test(text)) return [];
  const paths = pathsIn(withoutComments(text), rel);
  const code = withoutComments(text.replace(ONLY_TYPES, ''));
  // A test that Node runs may read a reader's file as text. It ships nowhere.
  const loaded = SOURCE.test(rel) && !rel.endsWith('.node-test.mjs') ? pathsIn(code, rel) : [];
  return READERS.flatMap(({ name, only, also }) => {
    if (loaded.some((path) => path.includes(`/${name}/`) && path !== `@intafaced/${name}/`))
      return [`loads a file from inside ${name}; use its one entry`];
    if (only === null || rel.startsWith(only.folder) || rel === only.entry) return [];
    const { folder, named, entry } = only;
    const out = [];
    if (loaded.includes(`@intafaced/${name}/`)) out.push(`loads ${name}, and only ${folder} may`);
    const allowed = also?.file === rel ? also.paths : [];
    if (named && paths.some((path) => named.test(path) && !allowed.includes(path))) out.push(`leads into ${folder}, and only ${entry} may`);
    return out;
  });
}

const ASKER = 'apps/raycast/';
const ASKER_LOADS = /^(?:\.{1,2}\/[\w./-]+|@raycast\/api|react)$/;
/** The one address outside the exchange: the page that a person opens themselves. It is no connection. */
const ASKER_PAGE = "const APP = 'https://beta.intafaced.com/walk-away';";
/** Raycast's own words for a button, and the name of the sign in the menu bar. They sign and order nothing. */
const ASKER_WORDS = /\bpriceSignificantFigures\b|\bAction(?:Panel)?\b|\bactions=\{|\bSafetySign\b/g;
/**
 * The Raycast extension reads one public account and does nothing else. Its own code never opens a connection, signs, orders or names an
 * account; the reader is opened in one file, for the one address it is given. What comes along from the app is held by its `bundle.test.ts`.
 */
export function checkAsker(text, rel) {
  const code = withoutComments(rel === `${ASKER}src/words.ts` ? text.replace(ASKER_PAGE, '') : text);
  // The one file of the app that is called like the way orders go.
  const plain = joined(code.replace("'../../customer/src/next/public/exchange'", "''")).replace(ASKER_WORDS, '');
  const out = [];
  for (const [, , spec] of withoutComments(text.replace(ONLY_TYPES, '')).matchAll(SPECIFIERS))
    if (!ASKER_LOADS.test(spec)) out.push(`loads ${spec}, which is not on its list`);
  if (HIDDEN_LOAD.test(code)) out.push('loads a module by a name the scan cannot read');
  const word = plain.match(SIGNS) ?? plain.match(ORDERS);
  if (word) out.push(`names ${word[0]}, and the extension can only read`);
  if (NETWORK.test(plain) || /\bconnect\b/.test(plain)) out.push('opens a connection of its own');
  if (/0x[0-9a-f]{40}/i.test(plain)) out.push('names an account; only the address somebody pasted may be read');
  const follows = [...code.matchAll(/\bfollow\s*\([^)]*\)?/g)].map(([call]) => call);
  if (follows.some((call) => rel !== `${ASKER}src/look.ts` || call !== 'follow(exchange, address)') || follows.length > 1)
    out.push('follows another account than the one it is given');
  if (rel !== `${ASKER}src/answer.ts` && pathsIn(withoutComments(text), rel).includes(`${ASKER}src/look/`))
    out.push('looks at an account; only src/answer.ts may');
  return out;
}

export function checkReaderPackage(json) {
  const out = DEP_KINDS.flatMap((kind) =>
    Object.keys(json[kind] ?? {})
      .filter((name) => !(READER_DEPS[kind] ?? []).includes(name))
      .map((name) => `${kind} ${name} is not on its list`),
  );
  if (Object.keys(json.exports ?? {}).join() !== '.') out.push('gives out more than its one entry');
  return out;
}

/**
 * The trader's record reads public accounts of the real exchange for a signed file (project-state decision PR #5741). It is a whole service,
 * so it is held by files: one names the addresses (its line in boundary-allow.json), one connects, one holds the key that seals a file, and
 * nothing in it can sign or send what an exchange or a chain would take.
 */
const RECORDER = 'services/svc-trader-record/';
const RECORDER_IMPORTS =
  /^(?:\.{1,2}\/[\w./-]+|node:(?:crypto|fs|path|url|zlib)|fastify|postgres|zod|@intafaced\/(?:config|db|money-math|feature-kit|trader-record-contract|contracts\/(?:guards|sleep)))$/;
const CONNECTS = /(?<![.\w])fetch\b|globalThis|\bWebSocket\b|\bXMLHttpRequest\b|\bEventSource\b/;
/** Not `usdSend` and its like: the chain's explorer calls a past movement so, and this service reads those. */
const TRADES = /\/exchange\b(?!\.js)|approve_?agent|mnemonic|secp256k1|keccak|msgpack|eth_send|raw_?transaction/i;
export function checkRecorder(text, rel) {
  const code = withoutComments(text);
  const plain = joined(code);
  // `Buffer.from('…')` loads nothing.
  const out = [...code.replace(/\.from\(/g, '.of(').matchAll(SPECIFIERS)]
    .filter(([, , spec]) => !RECORDER_IMPORTS.test(spec))
    .map(([, , spec]) => `loads ${spec}, which is not on its list`);
  if (HIDDEN_LOAD.test(code)) out.push('loads a module by a name the scan cannot read');
  if (rel !== `${RECORDER}src/venue/client.ts` && CONNECTS.test(plain)) out.push('opens a connection outside src/venue/client.ts');
  if (rel !== `${RECORDER}src/files/sign.ts` && /\bcreatePrivateKey\b|\bcreateSign\b|\bgenerateKey/.test(plain))
    out.push('holds a key outside src/files/sign.ts');
  const word = plain.match(TRADES);
  if (word) out.push(`names ${word[0]}, and this service can only read`);
  return out;
}

const VENUE = 'packages/venue-hyperliquid/src/';
/**
 * The one file that may name the real exchange and is there to trade on it. It holds facts and no code, and nobody loads it but the venue's own
 * start, behind the founders' lock. Nobody but the process that serves the venue loads that start either, so no package, page or service can
 * bring the real network along. Each name as a path, whole or put together from pieces.
 */
const REAL_NETWORK = `${VENUE}real-network.ts`;
const MAY_LOAD = [
  { path: /\breal-network\b/, near: /\breal-network\b/, what: 'the real network', by: [`${VENUE}start.ts`] },
  {
    path: /venue-hyperliquid[./](?:src|dist)[./]start\b/,
    near: /\.\/start(?:\.[jt]s)?['"`]/,
    what: 'the start of the venue',
    by: [`${VENUE}serve.ts`, `${VENUE}start.test.ts`],
  },
];
const REAL_NETWORK_IMPORTS = [
  "import type { HlMainnet } from './network.js';",
  "import { HL_MAINNET_SIGNING } from './signing.js';",
  'export const HL_MAINNET: HlMainnet = {',
];
const REAL_HOSTS = ["apiUrl: 'https://api.hyperliquid.xyz',", "hyperEvmRpcUrl: 'https://rpc.hyperliquid.xyz/evm',"];

export function checkRealNetwork(text) {
  const code = withoutComments(text);
  const lines = code
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
  const out = REAL_NETWORK_IMPORTS.filter((line, i) => lines[i] !== line).map((line) => `begins with another line than ${line}`);
  const facts = lines.slice(REAL_NETWORK_IMPORTS.length);
  // A name and a value, or a bracket: nothing that runs, reads a setting or loads a file.
  const fact = /^(?:[a-zA-Z]+: (?:'[^'\\]*'|[\d_]+|HL_MAINNET_SIGNING|[[{]|\{ [^{}()`$\\]* \}),?|[\]}]+[,;]?|\{)$/;
  out.push(...facts.filter((line) => !fact.test(line)).map((line) => `holds more than facts: ${line.slice(0, 80)}`));
  out.push(
    ...facts
      .filter((line) => /hyperliquid/i.test(line) && !REAL_HOSTS.includes(line) && line !== "venueId: 'hyperliquid',")
      .map((line) => `names another address: ${line.slice(0, 80)}`),
  );
  return out;
}

/** Who loads what only the venue's own start may load. */
export function checkLoadsReal(text, rel) {
  const code = joined(withoutComments(text));
  // The venue's own folder calls it "./start.js". Elsewhere that is somebody else's file, unless the whole path leads here.
  const own = rel.startsWith(VENUE);
  return MAY_LOAD.filter(
    ({ path, near, by }) => !by.includes(rel) && rel !== REAL_NETWORK && (path.test(code) || (own && near.test(code))),
  ).map(({ what }) => `loads ${what}`);
}

function* namedFiles(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (NAMED_SKIP.has(e.name)) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* namedFiles(p);
    else if (e.isFile() && NAMED.test(e.name)) yield p;
  }
}

function realExchange(root) {
  const out = [];
  const files = NAMED_ROOTS.filter((dir) => existsSync(join(root, dir))).flatMap((dir) => [...namedFiles(join(root, dir))]);
  for (const e of readdirSync(root, { withFileTypes: true })) if (e.isFile() && NAMED.test(e.name)) files.push(join(root, e.name));
  for (const file of files) {
    const rel = file
      .slice(root.length + 1)
      .split('\\')
      .join('/');
    const text = readFileSync(file, 'utf8');
    if (rel === REAL_NETWORK) out.push(...checkRealNetwork(text).map((detail) => ({ rule: 'R-host', file: rel, detail })));
    else if (!READERS.some(({ door }) => rel === door) && /xyz|hyperliquid|testnet|\\[xu]|%[2-7]/i.test(text))
      out.push(...namesRealExchange(text).map((detail) => ({ rule: 'R-host', file: rel, detail })));
    out.push(...checkLoadsReal(text, rel).map((detail) => ({ rule: 'R-host', file: rel, detail })));
    const reader = readerOf(rel);
    if (reader && rel === `${reader.root}package.json`)
      out.push(...checkReaderPackage(JSON.parse(text)).map((detail) => ({ rule: 'R-deps', file: rel, detail })));
    if (rel.startsWith(`${ASKER}src/`) && SOURCE.test(rel) && !TEST.test(rel))
      out.push(...checkAsker(text, rel).map((detail) => ({ rule: 'R-asker', file: rel, detail })));
    if (rel.startsWith(`${RECORDER}src/`) && SOURCE.test(rel) && !TEST.test(rel))
      out.push(...checkRecorder(text, rel).map((detail) => ({ rule: 'R-recorder', file: rel, detail })));
    // Not only code: a page and a settings file can lead to a file too.
    if (!reader) out.push(...checkReaderUse(text, rel).map((detail) => ({ rule: 'R-reader', file: rel, detail })));
    else if (SOURCE.test(rel) && !TEST.test(rel) && rel !== `${reader.root}vitest.config.ts`)
      out.push(...checkReader(text, rel).map((detail) => ({ rule: 'R-reader', file: rel, detail })));
    if (rel === REAL_DOLLARS) out.push(...checkRealDollars(text).map((detail) => ({ rule: 'R-dollars', file: rel, detail })));
    out.push(...checkLoadsDollars(text, rel).map((detail) => ({ rule: 'R-dollars', file: rel, detail })));
  }
  return out;
}

export function scan(root = ROOT) {
  const schemas = loadSchemas(root);
  const findings = [...packageDeps(root), ...workspaceCycles(root), ...realExchange(root)];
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

/**
 * The real dollars of the payment link: one file says where they are, facts alone, and two may load it. The start of svc-get-paid takes that network only
 * where nothing but the founders' release lets a payment go, and the app lets a wallet sign for it only in a build for real money. Each name as a path, whole
 * or put together from pieces.
 *
 * Two payments between the founders may go through that link: project-state decision PR #6226. The one test in `PUBLIC_LIST` is no decision but a false
 * alarm, and the pull request shows why.
 */
export const REAL_DOLLARS = 'packages/get-paid-contract/src/real-dollars.ts';
const MAY_LOAD_DOLLARS = [
  'services/svc-get-paid/src/env.ts',
  'apps/customer/src/next/get-paid/may-sign.ts',
  // Offers it to those two, by its name.
  'packages/get-paid-contract/package.json',
  // This guard and its planted mistakes.
  'tooling/ci/boundary-scan.mjs',
  'tooling/ci/boundary-scan.test.mjs',
];
const DOLLARS = [
  'export const REAL_DOLLARS = {',
  'chainId: 8_453,',
  "network: 'Base',",
  "coin: 'USDC',",
  "token: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913',",
  '} as const;',
];
export function checkRealDollars(text) {
  const lines = withoutComments(text)
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
  return lines.join('\n') === DOLLARS.join('\n') ? [] : ['holds something else than where USDC on Base is'];
}
/** Written out again the address is as good as the file, so it stands nowhere else. */
const MAY_NAME_DOLLARS = [
  REAL_DOLLARS,
  // What leaves a made wallet, behind the same lock (svc-protocol), and its test.
  'services/svc-protocol/src/embedded-wallet/real-sends.ts',
  'services/svc-protocol/src/embedded-wallet/real-networks.pg.test.ts',
  // The tests of the two that may load it.
  'services/svc-get-paid/test/env.test.ts',
  'apps/customer/src/next/get-paid/real-dollars.test.ts',
  'tooling/ci/boundary-scan.mjs',
  'tooling/ci/boundary-scan.test.mjs',
];
/** One line of one test, which holds each public address against the page that names it. It loads nothing and sends nothing. Anything else there is caught. */
const PUBLIC_LIST = 'packages/venue-hyperliquid/src/public-addresses.test.ts';
const PUBLIC_LINE = "  'token on Base': '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', // usdc\n";
/** One line of the facts of the venue's real network, where its deposits come from. The same decision, and that file has a guard of its own. */
const VENUE_FACTS = 'packages/venue-hyperliquid/src/real-network.ts';
const VENUE_LINE = "        token: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913',\n";
const MAY_SAY = { [PUBLIC_LIST]: PUBLIC_LINE, [VENUE_FACTS]: VENUE_LINE };
const GUARD = ['tooling/ci/boundary-scan.mjs', 'tooling/ci/boundary-scan.test.mjs'];
/** Without its plain imports, whose paths stand there to be read. */
const valuesOnly = (code) => code.replace(/^\s*(?:import|export)\b[^;]*?\bfrom\s*['"][^'"]*['"];?/gm, '');
/** Loaded by others, written out again, or handed on by one of the two that may have it. */
export function checkLoadsDollars(text, rel) {
  const out = [];
  const code = joined(withoutComments(text.replace(MAY_SAY[rel] ?? '', '')));
  const mayLoad = MAY_LOAD_DOLLARS.includes(rel) || rel === REAL_DOLLARS;
  if (!mayLoad && /\breal-dollars\b(?!\.test)/.test(code)) out.push('loads the real dollars');
  // A path that only the running program knows, or a whole folder by a pattern.
  const loadsUnseen = [...code.matchAll(/\b(?:import|require|import\.meta\.glob)\s*(?:<[^>]*>)?\(\s*([^)]*)/g)].some(([, path]) =>
    /get-paid-contract/.test(path)
      ? /[`$*+[]/.test(path)
      : !/^(['"`])[^'"`$*]*\1/.test(path) && /get-paid-contract['"`/]/.test(valuesOnly(code)),
  );
  if (loadsUnseen && !GUARD.includes(rel)) out.push('loads something of the contract by a path that nobody can read here');
  if (!MAY_NAME_DOLLARS.includes(rel) && /833589fcd6edb6e08f4c7c32d4f71b54bda02913/i.test(code)) out.push('names the real dollars');
  if (rel !== REAL_DOLLARS && /\.ts$/.test(rel) && /\bexport\s+(?:const|let|default|\{|\*)[^;]*?\bREAL_DOLLARS\b/.test(code) && mayLoad)
    out.push('hands the real dollars on');
  return out;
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
