import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import { BANK_SPACES_LIST } from './bank-spaces-list.js';
import { procedureJsonSchema, procedureSchemaFiles, replyAccepted, routePath, type ProcedureRecord } from './procedure.js';
import { CONTRACT_PROCEDURES } from './procedure-registry.js';
import { committedProcedureSchemas, sampleDisagreements } from './procedure-sides.js';

const PACKAGE = fileURLToPath(new URL('..', import.meta.url));
const committedSchemas = () => committedProcedureSchemas(new URL('../procedures/', import.meta.url));

/** A minimal record to plant faults in. */
const plant = (over: Partial<ProcedureRecord>): ProcedureRecord =>
  ({
    name: 'plant.call',
    service: 'svc-tax',
    transport: 'trpc',
    kind: 'query',
    path: 'plant',
    access: { caller: 'public' },
    refusals: {},
    input: z.object({ a: z.string() }),
    output: z.object({ ok: z.boolean() }),
    samples: [
      { verdict: 'accept', input: { a: 'x' } },
      { verdict: 'refuse', input: {} },
    ],
    ...over,
  }) as ProcedureRecord;

describe('the written records of calls', () => {
  const services = [...new Set(CONTRACT_PROCEDURES.map((r) => r.service))].sort();
  let readOnce: Record<string, string> | undefined;
  it.each(services)("every %s record's samples get the same verdict from its zod schema and from its committed JSON export", (service) => {
    const file = `${service}.schema.json`;
    const committed = (readOnce ??= committedSchemas());
    const own = file in committed ? { [file]: committed[file] ?? '' } : {};
    expect(
      sampleDisagreements(
        CONTRACT_PROCEDURES.filter((r) => r.service === service),
        own,
      ),
    ).toEqual([]);
  });

  describe('the export refuses what JSON Schema would erase, rather than erasing it', () => {
    it('an unnamed refinement', () => {
      expect(() => procedureJsonSchema(plant({ input: z.object({ a: z.string().refine((v) => v !== 'x') }) }))).toThrow(
        'input.a (.refine/.superRefine',
      );
    });
    it("an answer's refinement unless `outputChecks` names it where it sits, and a name that names none", () => {
      const output = z.object({ cap: z.number().refine((v) => v >= 0) });
      expect(() => procedureJsonSchema(plant({ output }))).toThrow('.output.cap (.refine/.superRefine');
      const json = procedureJsonSchema(
        plant({ output, outputChecks: { cap_holds: { at: 'output.cap', says: 'a cap is never negative' } } }),
      );
      expect(json.outputChecks).toEqual({ cap_holds: { at: 'output.cap', says: 'a cap is never negative' } });
      expect(() => procedureJsonSchema(plant({ outputChecks: { gone: { at: 'output.a', says: 'was there' } } }))).toThrow(
        'output check gone names no refinement here',
      );
    });
    it('an input or output that accepts anything', () => {
      expect(() => procedureJsonSchema(plant({ input: z.object({ a: z.unknown() }) }))).toThrow('z.unknown');
      expect(() => procedureJsonSchema(plant({ output: z.object({ a: z.any() }) }))).toThrow('z.any');
    });
    it('a `z.lazy`, forward or recursive, written exactly (a cycle as `$ref`), and what it points to still checked', () => {
      // svc-campaigns' shapes: a rule tree whose parts are trees, and a field named before its schema.
      type Tree = { op: 'all' | 'any'; parts: Tree[] } | { fact: string };
      const tree: z.ZodType<Tree> = z.lazy(() =>
        z.union([z.object({ op: z.enum(['all', 'any']), parts: z.array(tree).max(8) }).strict(), z.object({ fact: z.string() }).strict()]),
      );
      const record = plant({
        input: z.object({ tree }).strict(),
        output: z.object({ limits: z.lazy(() => limits).nullish() }),
        samples: [
          { verdict: 'accept', input: { tree: { op: 'all', parts: [{ fact: 'kyc' }, { op: 'any', parts: [] }] } } },
          { verdict: 'refuse', input: { tree: { op: 'all', parts: [{ fact: 1 }] } } },
          { verdict: 'refuse', input: { tree: { op: 'all', parts: [{ op: 'none', parts: [] }] } } },
        ],
      });
      const limits = z.object({ cap: z.string() });
      const json = procedureJsonSchema(record);
      expect(JSON.stringify(json.input)).toContain('"$ref"');
      expect(json.output).toMatchObject({
        properties: { limits: { anyOf: [{ properties: { cap: { type: 'string' } } }, { type: 'null' }] } },
      });
      const files = procedureSchemaFiles([record]);
      expect(sampleDisagreements([record], files)).toEqual([]);
      const hidden: z.ZodType = z.lazy(() => z.object({ next: hidden.optional(), at: z.string().refine((v) => v !== '') }));
      expect(() => procedureJsonSchema(plant({ output: z.object({ a: z.lazy(() => z.unknown()) }) }))).toThrow('z.unknown');
      expect(() => procedureJsonSchema(plant({ output: hidden }))).toThrow('output.at (.refine');
    });
  });

  describe("a caller's own checks over the reply live in the record (`accept`)", () => {
    const strict = plant({
      output: z.object({ ok: z.boolean() }),
      accept: {
        'plant.ok_is_true': { says: 'the reply says ok', holds: (reply) => z.object({ ok: z.literal(true) }).safeParse(reply).success },
      },
    });
    it('every check must hold for the reply to be accepted', () => {
      expect(replyAccepted(strict, { ok: true })).toBe(true);
      expect(replyAccepted(strict, { ok: false })).toBe(false);
      expect(replyAccepted(plant({}), { ok: false })).toBe(true);
    });
  });

  it('a held space reads with no ledger account, and a ledger space must carry one shape', () => {
    const row = {
      id: 's',
      assetId: 'EUR',
      kind: 'primary',
      name: 'TEST',
      goalTarget: null,
      lockedUntil: null,
      unlocksAt: null,
      unlockRequestedAt: null,
      billsPot: null,
      balance: '1',
    };
    const heldAt = {
      label: 'TEST partner',
      asOf: '2026-11-18T00:00:00.000Z',
      figure: { state: 'known', source: 'TEST', amount: '1', asOf: '2026-11-18T00:00:00.000Z', staleAfterMs: 1, reason: null },
    };
    expect(BANK_SPACES_LIST.output.safeParse([{ ...row, ledgerAccount: null, heldAt }]).success).toBe(true);
    expect(BANK_SPACES_LIST.output.safeParse([{ ...row, ledgerAccount: { ownerType: 'user' }, heldAt: null }]).success).toBe(false);
    expect(BANK_SPACES_LIST.output.safeParse([{ ...row, balance: 1, ledgerAccount: null, heldAt }]).success).toBe(false);
  });

  it('fills an HTTP route template and refuses a missing part', () => {
    const route = { transport: 'http', method: 'POST', path: '/markets/:marketId/orders' } as const;
    expect(routePath(route, { marketId: 'BTC/USDT' })).toBe('/markets/BTC%2FUSDT/orders');
    expect(() => routePath(route, {})).toThrow('needs :marketId');
  });
});

describe('the registry under parallel changes', () => {
  // Two changes off one base, each adding records, merged by git: what `procedures:write` writes must be what the merge
  // leaves (else main goes stale with every PR green), or the merge must conflict.
  const SCRIPT = join(PACKAGE, 'scripts', 'procedure-registry.mjs');
  const record = (name: string) => `export const ${name} = defineProcedure({});\n`;
  const repo = () => {
    const dir = mkdtempSync(join(tmpdir(), 'registry-merge-'));
    mkdirSync(join(dir, 'src'));
    const git = (...args: string[]) =>
      spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, encoding: 'utf8' });
    const write = () => execFileSync('node', [SCRIPT, '.', 'ALL', './procedure.js'], { cwd: dir, stdio: 'pipe' });
    const fresh = () => spawnSync('node', [SCRIPT, '.', 'ALL', './procedure.js', '--check'], { cwd: dir }).status === 0;
    // Each file a few records, the files many, so a fixed-size part would cross files.
    for (const f of ['a', 'b', 'c', 'd', 'e', 'f'])
      writeFileSync(join(dir, 'src', `${f}.ts`), [1, 2, 3].map((n) => record(`${f.toUpperCase()}${n}`)).join(''));
    write();
    git('init', '-q', '-b', 'base');
    git('add', '-A');
    git('commit', '-qm', 'base');
    const change = (branch: string, file: string, name: string) => {
      git('switch', '-q', '-c', branch, 'base');
      appendFileSync(join(dir, 'src', `${file}.ts`), record(name));
      write();
      git('commit', '-qam', branch);
    };
    const merge = (into: string, from: string) => {
      git('switch', '-q', into);
      return git('merge', '-q', '--no-edit', from).status === 0;
    };
    return { change, merge, fresh };
  };

  it('two changes adding records to different files merge into what procedures:write writes', () => {
    const r = repo();
    r.change('x', 'a', 'A4');
    r.change('y', 'b', 'B4');
    expect(r.merge('y', 'x')).toBe(true);
    expect(r.fresh()).toBe(true);
  });

  it('two changes adding records to one file conflict in git, never merge stale', () => {
    const r = repo();
    r.change('x', 'c', 'C4');
    r.change('y', 'c', 'C5');
    expect(r.merge('y', 'x')).toBe(false);
  });

  it('registers bank.ops.partnerPayInRecon for founder partner pay-in reconciliation (#12380)', () => {
    const proc = CONTRACT_PROCEDURES.find((p) => p.name === 'bank.ops.partnerPayInRecon');
    expect(proc).toBeDefined();
    expect(proc).toMatchObject({
      service: 'svc-bank',
      transport: 'trpc',
      kind: 'query',
      path: 'ops.partnerPayInRecon',
      access: { caller: 'scope', scope: 'admin:read' },
    });
  });

  it('registers agents.ops.reconcileSpendHolds for operator stale spend-hold reconciliation (#6044)', () => {
    const proc = CONTRACT_PROCEDURES.find((p) => p.name === 'agents.ops.reconcileSpendHolds');
    expect(proc).toBeDefined();
    expect(proc).toMatchObject({
      service: 'svc-agents',
      transport: 'trpc',
      kind: 'mutation',
      path: 'ops.reconcileSpendHolds',
      access: { caller: 'scope', scope: 'admin:write', module: 'agents', person: true, check: 'requireMfa' },
    });
  });
});
