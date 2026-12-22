import { readdirSync, readFileSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import ajvFormats from 'ajv-formats';
import { NO_INPUT, type ProcedureRecord, type ProcedureSample } from './procedure.js';

const NAMED_CODES: ReadonlySet<string> = new Set(['custom', 'invalid_format']);

interface ExportedRecord {
  readonly input: Record<string, unknown> | null;
  readonly inputOptional?: true;
}

export function sampleDisagreements(records: readonly ProcedureRecord[], exports: Readonly<Record<string, string>>): string[] {
  const exported: Record<string, ExportedRecord> = {};
  for (const text of Object.values(exports)) {
    const file: { procedures: Record<string, ExportedRecord> } = JSON.parse(text);
    Object.assign(exported, file.procedures);
  }
  const ajv = new Ajv2020({ strict: false });
  ajvFormats.default(ajv);
  const out: string[] = [];
  for (const record of records) {
    const json = exported[record.name];
    if (json === undefined) {
      out.push(`${record.name}: not in the JSON export`);
      continue;
    }
    const validate = json.input === null ? undefined : ajv.compile(json.input);
    record.samples.forEach((sample: ProcedureSample, i) => {
      const label = `${record.name} sample ${i} (${JSON.stringify(sample.input)})`;
      const absent = !('input' in sample) || sample.input === undefined;
      const zod = record.input.safeParse(sample.input);
      if (zod.success !== (sample.verdict === 'accept'))
        out.push(`${label}: zod says ${zod.success ? 'accept' : 'refuse'}, the record says ${sample.verdict}`);
      if (sample.by !== undefined && !zod.success && zod.error.issues.some((issue) => !NAMED_CODES.has(issue.code))) {
        out.push(`${label}: refused by more than ${sample.by}: ${zod.error.issues.map((issue) => issue.message).join('; ')}`);
      }
      const exportAccepts = absent
        ? record.input === NO_INPUT || json.inputOptional === true
        : validate === undefined
          ? false
          : validate(sample.input) === true;
      const exportShould = sample.by === undefined ? sample.verdict === 'accept' : true;
      if (exportAccepts !== exportShould) {
        out.push(`${label}: the JSON export says ${exportAccepts ? 'accept' : 'refuse'}, it should ${exportShould ? 'accept' : 'refuse'}`);
      }
    });
  }
  return out;
}

export const RUST_READ_SERVICES = ['svc-academy', 'svc-bank', 'svc-dex', 'svc-tax'] as const;

export function rustRecordFiles(records: readonly ProcedureRecord[]): Record<string, string> {
  return Object.fromEntries(
    RUST_READ_SERVICES.map((service) => {
      const calls = records
        .filter((r) => r.service === service)
        .sort((a, b) => a.name.localeCompare(b.name))
        .map(({ name, module, transport, path, access, refusals, samples, ...record }) => [
          name,
          {
            service,
            module,
            transport,
            ...('kind' in record ? { kind: record.kind } : { method: record.method }),
            path,
            access,
            refusals,
            samples,
          },
        ]);
      const file = {
        $comment:
          'What the Rust tests read of these calls. Written by `procedures:write`, held by procedure-registry.test.ts. Do not edit by hand.',
        procedures: Object.fromEntries(calls),
      };
      return [`${service}.schema.json`, `${JSON.stringify(file, null, 2)}\n`];
    }),
  );
}

export function rustRecordDrift(dir: URL, records: readonly ProcedureRecord[]): string[] {
  const wanted = rustRecordFiles(records);
  const names = readdirSync(dir).filter((name) => name.endsWith('.schema.json'));
  const committed = Object.fromEntries(names.map((name) => [name, readFileSync(new URL(name, dir), 'utf8')]));
  const same = (name: string) =>
    name in committed &&
    name in wanted &&
    JSON.stringify(JSON.parse(committed[name] ?? '')) === JSON.stringify(JSON.parse(wanted[name] ?? ''));
  return [...new Set([...Object.keys(wanted), ...names])]
    .filter((name) => !same(name))
    .map((name) => `procedures/${name} is not what its records say: run \`pnpm --filter @intafaced/contracts procedures:write\``);
}
