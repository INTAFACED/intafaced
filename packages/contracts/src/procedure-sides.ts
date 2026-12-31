import { Ajv2020 } from 'ajv/dist/2020.js';
import ajvFormats from 'ajv-formats';
import { NO_INPUT, type ProcedureRecord, type ProcedureSample } from './procedure.js';

const NAMED_CODES: ReadonlySet<string> = new Set(['custom', 'invalid_format']);

interface ExportedRecord {
  readonly input: Record<string, unknown> | null;
  readonly inputOptional?: true;
}

/**
 * For the test of a contract package: where a sample of a written call gets another verdict than its record says, from the schema or from the JSON
 * that is written from it. Empty means that both sides say the same.
 */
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
