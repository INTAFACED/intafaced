import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSync } from 'vite';
import { describe, expect, it } from 'vitest';
import { stripContractsSource } from './strip-contracts.mjs';

const CUSTOMER_SRC = fileURLToPath(new URL('../src', import.meta.url));
const CONTRACT_FILE = '/repo/packages/contracts/dist/bank-business-procedures.js';
const PROCEDURE_FILE = '/repo/packages/contracts/dist/procedure.js';
const STRIPPED_FIELDS = new Set(['samples', 'checks', 'outputChecks', 'access', 'input']);
const PROC_TYPES = new Set(['AppProcedure', 'ProcedureRecord']);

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

function walkRuntime(node, visit) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const child of node) walkRuntime(child, visit);
    return;
  }
  if (typeof node.type === 'string') {
    if (
      node.type.startsWith('TS') &&
      node.type !== 'TSAsExpression' &&
      node.type !== 'TSSatisfiesExpression' &&
      node.type !== 'TSNonNullExpression'
    ) {
      return;
    }
    visit(node);
  }
  for (const key in node) {
    if (key !== 'parent' && key !== 'typeAnnotation' && key !== 'typeParameters' && key !== 'returnType') {
      walkRuntime(node[key], visit);
    }
  }
}

function isDirectProcedureType(node, genericParams) {
  if (!node || typeof node !== 'object') return false;
  if (node.type === 'TSTypeAnnotation') return isDirectProcedureType(node.typeAnnotation, genericParams);
  if (node.type === 'TSParenthesizedType') return isDirectProcedureType(node.typeAnnotation, genericParams);
  if (node.type === 'TSUnionType' || node.type === 'TSIntersectionType') {
    return node.types.some((member) => isDirectProcedureType(member, genericParams));
  }
  if (node.type === 'TSTypeReference' && node.typeName?.type === 'Identifier') {
    return PROC_TYPES.has(node.typeName.name) || genericParams.has(node.typeName.name);
  }
  return false;
}

const STRIPPED_PATTERN = /\b(?:samples|checks|outputChecks|access|input)\b/;

function scanStrippedFieldReads(file) {
  const code = readFileSync(file, 'utf8');
  if (!STRIPPED_PATTERN.test(code)) return [];
  if (!code.includes('@intafaced/contracts') && !code.includes('AppProcedure') && !code.includes('ProcedureRecord')) return [];
  const { program, errors } = parseSync(file, code);
  if (errors.length > 0) return [];

  const procVars = new Set();
  for (const stmt of program.body) {
    if (stmt.type !== 'ImportDeclaration' || stmt.importKind === 'type') continue;
    const source = stmt.source.value;
    if (!source.startsWith('@intafaced/contracts/') || !source.endsWith('-procedures')) continue;
    for (const spec of stmt.specifiers) {
      if (spec.type === 'ImportSpecifier' && spec.importKind !== 'type' && /^[A-Z][A-Z0-9_]+$/.test(spec.imported.name)) {
        procVars.add(spec.local.name);
      }
    }
  }

  const genericParams = new Set();
  const collectParams = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const child of node) collectParams(child);
      return;
    }
    if (node.type === 'TSTypeParameter' && node.constraint && isDirectProcedureType(node.constraint, genericParams)) {
      const name = typeof node.name === 'string' ? node.name : node.name?.name;
      if (name) genericParams.add(name);
    }
    for (const key in node) if (key !== 'parent') collectParams(node[key]);
  };
  collectParams(program);

  const collectTypedIds = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const child of node) collectTypedIds(child);
      return;
    }
    if (node.type === 'Identifier' && node.typeAnnotation && isDirectProcedureType(node.typeAnnotation, genericParams)) {
      procVars.add(node.name);
    }
    for (const key in node) if (key !== 'parent') collectTypedIds(node[key]);
  };
  collectTypedIds(program);

  if (procVars.size === 0) return [];
  const hits = [];
  walkRuntime(program, (node) => {
    if (node.type !== 'MemberExpression' || node.object.type !== 'Identifier' || !procVars.has(node.object.name)) return;
    const prop = node.computed
      ? node.property.type === 'Literal' && typeof node.property.value === 'string'
        ? node.property.value
        : null
      : node.property.type === 'Identifier'
        ? node.property.name
        : null;
    if (prop !== null && STRIPPED_FIELDS.has(prop)) {
      hits.push(`${relative(CUSTOMER_SRC, file)}:${node.object.name}.${prop}`);
    }
  });
  return hits;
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

  // Catches: contract test metadata (samples/checks/outputChecks/access/input) leaking into customer JS bundles or stripping runtime-needed refusals/output/accept
  it('strips test metadata and wraps top-level schema calls in PURE IIFEs while preserving refusals, output, and accept', () => {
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
    expect(out).toContain('refusals: { bad: "BAD_REQUEST" }');
    expect(out).toContain('output: z.array(helperSchema)');
    expect(out).toContain('accept: { nonEmpty: { says: "ok", holds: () => true } }');
    expect(out).not.toContain('samples:');
    expect(out).not.toContain('checks:');
    expect(out).not.toContain('outputChecks:');
    expect(out).not.toContain('access:');
    expect(out).not.toContain('input:');
  });

  // Catches: any customer runtime caller reading a field stripped by strip-contracts (samples, checks, outputChecks, access, or input outside market.listing)
  it('keeps input on market.listing and verifies no other customer runtime caller reads any stripped procedure field', () => {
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

    const reads = walkSourceFiles(CUSTOMER_SRC).flatMap(scanStrippedFieldReads);
    expect(reads).toEqual(['features/more/MarketListingPage.tsx:MARKET_LISTING.input']);
  });

  // Catches: server-only JSON schema exporters in procedure-strict-schema.js or procedure.js pulling schema-export code into browser builds or being called by customer runtime code
  it('strips server-only JSON schema helpers from procedure.js and procedure-strict-schema.js and verifies no customer runtime file imports them', () => {
    const strictOut = stripContractsSource(
      '/repo/packages/contracts/dist/procedure-strict-schema.js',
      'import { z } from "zod"; export const jsonValueSchema = z.json(); export function exportJsonSchema(s) { return z.toJSONSchema(s); }',
    );
    expect(strictOut).not.toBeNull();
    expect(strictOut).toContain('export const jsonValueSchema = /*#__PURE__*/ (() => z.json())();');
    expect(strictOut).not.toContain('toJSONSchema');

    const procCode = [
      'import { exportJsonSchema } from "./procedure-strict-schema.js";',
      'export function defineProcedure(record) { return Object.freeze(record); }',
      'export function procedureJsonSchema(record) { return exportJsonSchema(record.output, "output"); }',
      'export function procedureSchemaFiles(records) { return records.map(procedureJsonSchema); }',
    ].join('\n');
    const procOut = stripContractsSource(PROCEDURE_FILE, procCode);
    expect(procOut).not.toBeNull();
    expect(procOut).not.toContain('./procedure-strict-schema.js');
    expect(procOut).toContain('JSON schema export is not available in browser builds');

    const serverOnlyExports = new Set([
      'exportJsonSchema',
      'strictJsonSchema',
      'portabilityFindings',
      'SchemaNotPortableError',
      'REFINEMENT',
      'REWRITTEN_CHECK',
      'procedureJsonSchema',
      'procedureSchemaFiles',
    ]);
    const imports = [];
    for (const file of walkSourceFiles(CUSTOMER_SRC)) {
      const text = readFileSync(file, 'utf8');
      if (!text.includes('@intafaced/contracts')) continue;
      const { program, errors } = parseSync(file, text);
      if (errors.length > 0) continue;
      for (const stmt of program.body) {
        if (stmt.type !== 'ImportDeclaration' || stmt.importKind === 'type') continue;
        if (!stmt.source.value.startsWith('@intafaced/contracts')) continue;
        for (const spec of stmt.specifiers) {
          if (spec.type === 'ImportSpecifier' && spec.importKind !== 'type' && serverOnlyExports.has(spec.imported.name)) {
            imports.push(`${relative(CUSTOMER_SRC, file)}:${spec.imported.name}`);
          }
        }
      }
    }
    expect(imports).toEqual([]);
  });
});
