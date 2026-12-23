import { CONTRACT_PROCEDURES } from '@intafaced/contracts/procedure-registry';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { MODULE_IDS, moduleForApi, moduleForPage } from '@/lib/modules';
import {
  BANK_CUSTOMER_BALANCES,
  BANK_CUSTOMER_ENTRIES,
  BANK_CUSTOMER_ENTRIES_CHECK,
  DESKS,
  DESK_IDS,
  PAY_TRANSFER_DETAIL,
  allReads,
} from './catalog';
import type { DeskSpec, ReadSpec } from './types';

const ROUTER: Record<ReadSpec['module'], string | null> = {
  bank: 'svc-bank',
  p2p: 'svc-p2p',
  identity: null,
  trade: null,
  pay: null,
  support: null,
  notify: null,
  agents: null,
};
const source = (service: string) => {
  const src = fileURLToPath(new URL(`../../../../../services/${service}/src`, import.meta.url));
  const filesOf = (dir: string, suffix: string) =>
    existsSync(join(src, dir))
      ? readdirSync(join(src, dir))
          .filter((name) => name.endsWith(suffix) && !name.includes('.test.'))
          .sort()
          .map((name) => readFileSync(join(src, dir, name), 'utf8'))
      : [];
  return [...filesOf('router', '.router.ts'), ...filesOf('routes', '.ts'), readFileSync(join(src, 'router.ts'), 'utf8')].join('\n');
};

const rustCalls = (service: string): Map<string, string> | null => {
  const file = fileURLToPath(new URL(`../../../../../crates/${service}/src/door/calls.rs`, import.meta.url));
  if (!existsSync(file)) return null;
  const text = readFileSync(file, 'utf8');
  return new Map([...text.matchAll(/path: "([^"]+)",\s*kind: Kind::(Query|Mutation),/g)].map((m) => [m[1]!, m[2]!]));
};

const all = [
  ...DESK_IDS.flatMap((id) => allReads(DESKS[id]).map((read) => ({ desk: DESKS[id] as DeskSpec, read }))),
  { desk: DESKS.bank as DeskSpec, read: PAY_TRANSFER_DETAIL },
];

describe('every desk is a real console module', () => {
  it.each(DESK_IDS)('%s: page, API and nav belong to its module', (id) => {
    const desk = DESKS[id];
    expect(MODULE_IDS).toContain(desk.module);
    expect(moduleForApi(desk.endpoint)).toBe(desk.module);
    expect(moduleForPage(`/${desk.module}`)).toBe(desk.module);
  });
});

describe('the desks cover what the product order asks for', () => {
  it('bank: the customer balances lookup is a section action, so nothing about a customer is read with the page', () => {
    const section = DESKS.bank.sections.find((s) => s.id === 'customer-balances')!;
    expect(section.sectionAction).toBe('bank.customer.balances');
    expect(section.reads).toEqual([]);
    expect(allReads(DESKS.bank).map((r) => r.procedure)).not.toContain('ops.customerBalances');
    expect(BANK_CUSTOMER_BALANCES.procedure).toBe('ops.customerBalances');
    expect(BANK_CUSTOMER_ENTRIES.procedure).toBe(BANK_CUSTOMER_ENTRIES_CHECK.procedure);
    expect(BANK_CUSTOMER_ENTRIES.input).toBeUndefined();
  });
});

function serviceSources(service: string): string[] {
  const root = fileURLToPath(new URL(`../../../../../services/${service}/src`, import.meta.url));
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (name.endsWith('.ts') && !name.includes('.test.')) out.push(readFileSync(full, 'utf8'));
    }
  };
  walk(root);
  return out;
}

describe('a read whose call has a record takes its module and path from the record', () => {
  it.each(all.filter((a) => a.read.recordName !== undefined).map((a) => [a.read.id, a.read] as const))('%s', (_id, read) => {
    const record = CONTRACT_PROCEDURES.find((r) => r.name === read.recordName);
    expect(record, `${read.recordName} is a record`).toBeDefined();
    expect(record!.transport === 'trpc' && record!.kind).toBe('query');
    expect([read.module, read.procedure]).toEqual([record!.module, record!.transport === 'trpc' ? record!.path : null]);
  });
});

const byName = all.filter((a) => a.read.recordName === undefined).map((a) => [a.read.id, a.read] as const);

it.each(byName)('every read names a QUERY that exists in the owning router (drift guard): %s', (_id, read) => {
  const service = ROUTER[read.module];
  expect(service, `${read.module} has a router mapping`).not.toBeNull();
  const calls = rustCalls(service!);
  if (calls) {
    expect(calls.get(read.procedure), `${service} has ${read.procedure}`).toBeDefined();
    expect(calls.get(read.procedure), `${read.procedure} is a query`).toBe('Query');
    return;
  }
  const text = source(service!);
  const parts = read.procedure.split('.');
  let from = 0;
  if (parts.length === 2) {
    const group = new RegExp(
      `(\\b${parts[0]}: router\\(|const ${parts[0]} = router\\(|export function create${parts[0]![0]!.toUpperCase()}${parts[0]!.slice(1)}Router\\(|export function ${parts[0]}Routes\\()`,
    ).exec(text);
    expect(group, `${service} has a ${parts[0]} group`).not.toBeNull();
    from = group!.index;
  }
  const name = parts[parts.length - 1]!;
  const area = parts.length === 1 ? new RegExp(`\\b${name}: (\\w+Routes)\\(`).exec(text)?.[1] : undefined;
  if (area) from = text.indexOf(`export function ${area}(`);
  const proc = area
    ? new RegExp(`export function ${area}\\(`).exec(text.slice(from))
    : new RegExp(`\\b${name}: (\\w*Procedure)\\b`).exec(text.slice(from));
  expect(proc, `${service} has ${read.procedure}`).not.toBeNull();
  const rest = text.slice(from + proc!.index + 1);
  const next = rest.search(/\n\s+[a-zA-Z]+: (\w*Procedure)\b/);
  let body = next === -1 ? rest : rest.slice(0, next);
  if (area) body = rest.slice(0, rest.search(/\nexport function /) >>> 0);
  if (!body.includes('.query(') && !body.includes('.mutation(')) {
    const factory = new RegExp(`\\b${name}: (\\w+Procedure)\\(`).exec(text.slice(from))?.[1];
    expect(factory, `${read.procedure} is defined inline or by a factory`).toBeTruthy();
    const file = serviceSources(service!).find((src) => src.includes(`export function ${factory}(`));
    expect(file, `${factory} is defined in ${service}`).toBeTruthy();
    const start = file!.indexOf(`export function ${factory}(`);
    const after = file!.slice(start + 1);
    const end = after.search(/\nexport function /);
    body = end === -1 ? after : after.slice(0, end);
  }
  expect(body.includes('.query('), `${read.procedure} is a query`).toBe(true);
  expect(body.includes('.mutation('), `${read.procedure} is not a mutation`).toBe(false);
});
