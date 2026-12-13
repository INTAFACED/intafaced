import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { stripContractsSource } from './strip-contracts.mjs';

const CUSTOMER_SRC = fileURLToPath(new URL('../src', import.meta.url));
const CONTRACT_FILE = '/repo/packages/contracts/dist/bank-business-procedures.js';
const PROCEDURE_FILE = '/repo/packages/contracts/dist/procedure.js';

function walkSourceFiles(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      walkSourceFiles(full, out);
      continue;
    }
    if (!/\.(?:ts|tsx)$/.test(entry) || /\.(?:test|spec)\.(?:ts|tsx)$/.test(entry)) continue;
    out.push(full);
  }
  return out;
}

describe('strip-contracts build transform', () => {
  // Catches: non-contract application modules being accidentally rewritten by the build plugin
  it('leaves non-contract files and excluded contract files untouched', () => {
    const sample = 'export const X = defineProcedure({ name: "a", samples: [] });';
    expect(stripContractsSource('/repo/apps/customer/src/app/App.tsx', sample)).toBeNull();
    expect(stripContractsSource('/repo/packages/contracts/dist/openapi-from-zod.js', sample)).toBeNull();
    expect(stripContractsSource('/repo/packages/contracts/dist/procedure-registry.js', sample)).toBeNull();
  });

  // Catches: defineProcedure keeping runtime sample validation in browser builds after stripping samples
  it('turns defineProcedure in procedure.js into a pure identity function', () => {
    const code = [
      'export const NO_INPUT = z.undefined();',
      'export function defineProcedure(record) {',
      '  if (!record.samples.length) throw new Error("missing samples");',
      '  return Object.freeze(record);',
      '}',
    ].join('\n');
    const out = stripContractsSource(PROCEDURE_FILE, code);
    expect(out).not.toBeNull();
    expect(out).toContain('export function defineProcedure(record) { return record; }');
    expect(out).toContain('/*#__PURE__*/ (() => (z.undefined()))()');
  });

  // Catches: contract test metadata (samples/checks/refusals/access/input) leaking into customer JS bundles or missing PURE annotations
  it('strips test metadata and wraps top-level schema calls in PURE IIFEs while preserving output and accept', () => {
    const code = [
      'export const helperSchema = z.object({ id: z.string() });',
      'export const PROC = defineProcedure({',
      '  name: "bank.business.list",',
      '  service: "svc-bank",',
      '  module: "bank",',
      '  transport: "trpc",',
      '  kind: "query",',
      '  path: "business.list",',
      '  access: { caller: "scope", scope: "bank:read" },',
      '  refusals: { bad: "BAD_REQUEST" },',
      '  checks: { positive: { at: "amount", says: "gt 0" } },',
      '  outputChecks: { ok: { at: "id", says: "uuid" } },',
      '  input: z.object({ limit: z.number() }),',
      '  output: z.array(helperSchema),',
      '  accept: { nonEmpty: { says: "ok", holds: () => true } },',
      '  samples: [{ verdict: "accept", input: {} }],',
      '});',
    ].join('\n');
    const out = stripContractsSource(CONTRACT_FILE, code);
    expect(out).not.toBeNull();
    expect(out).toContain('/*#__PURE__*/ (() => (z.object({ id: z.string() })))()');
    expect(out).toContain('/*#__PURE__*/ (() => (defineProcedure({');
    expect(out).toContain('output: z.array(helperSchema)');
    expect(out).toContain('accept: { nonEmpty: { says: "ok", holds: () => true } }');
    expect(out).not.toContain('samples:');
    expect(out).not.toContain('checks:');
    expect(out).not.toContain('outputChecks:');
    expect(out).not.toContain('refusals:');
    expect(out).not.toContain('access:');
    expect(out).not.toContain('input:');
  });

  // Catches: stripping input from market.listing which MarketListingPage validates client-side
  it('keeps input on market.listing and confirms no other customer runtime caller parses procedure.input', () => {
    const code = [
      'export const MARKET_LISTING = defineProcedure({',
      '  name: "market.listing",',
      '  input: z.object({ listingId: z.string() }),',
      '  output: z.object({ ok: z.boolean() }),',
      '  samples: [{ verdict: "accept", input: { listingId: "a" } }],',
      '});',
    ].join('\n');
    const out = stripContractsSource('/repo/packages/contracts/dist/market-procedures.js', code);
    expect(out).toContain('input: z.object({ listingId: z.string() })');
    expect(out).not.toContain('samples:');

    const callers = [];
    for (const file of walkSourceFiles(CUSTOMER_SRC)) {
      const text = readFileSync(file, 'utf8');
      const matches = text.matchAll(/\b([A-Z][A-Z0-9_]+)\.input\.(?:safeParse|parse)\b/g);
      for (const m of matches) callers.push(m[1]);
    }
    expect(callers).toEqual(['MARKET_LISTING']);
  });
});
