import { z } from 'zod';
import type { Scope } from '@intafaced/auth';
import type { KycTier, ModuleId, Plane } from '@intafaced/config';
import type { ServiceName, ServingServiceName } from './service-keys.js';
import {
  exportJsonSchema,
  portabilityFindings,
  REFINEMENT,
  REWRITTEN_CHECK,
  SchemaNotPortableError,
  strictJsonSchema,
  type PortabilityFinding,
} from './procedure-strict-schema.js';

export interface TrpcTransport {
  readonly transport: 'trpc';
  readonly kind: 'query' | 'mutation';
  readonly path: string;
}

export interface HttpTransport {
  readonly transport: 'http';
  readonly method: 'GET' | 'POST';
  readonly path: `/${string}`;
  readonly params?: z.ZodObject<Record<string, z.ZodString>>;
}

/**
 * What a program's key may do with a call that a person may make: `never`; `only_tighter`, and then the service compares with what stands
 * (`onlyThePersonLoosens`); or `any`, because nothing it does can loosen a limit or silence a warning. `keys-never-loosen.test.ts` asks every new
 * call for one of them.
 */
export type KeysMay = 'never' | 'only_tighter' | 'any';

export type Access =
  | { readonly caller: 'public' }
  | { readonly caller: 'jurisdiction'; readonly module: ModuleId; readonly plane?: Plane }
  | {
      readonly caller: 'scope';
      readonly scope: Scope;
      readonly module?: ModuleId;
      readonly plane?: Plane;
      readonly tier?: KycTier;
      readonly person?: boolean;
      readonly ownSession?: string;
      readonly keys?: KeysMay;
      readonly check?: string;
    }
  | {
      readonly caller: 'anyScope';
      readonly scopes: readonly [Scope, ...Scope[]];
      readonly module?: ModuleId;
      readonly plane?: Plane;
      readonly check?: string;
    }
  | {
      readonly caller: 'service';
      readonly callers: readonly ServiceName[];
      readonly forbidden?: string;
    }
  | {
      readonly caller: 'person';
      readonly scope?: Scope;
      readonly module?: ModuleId;
      readonly plane?: Plane;
      readonly tier?: KycTier;
      readonly check?: string;
    }
  | { readonly caller: 'signedIn'; readonly module?: ModuleId; readonly plane?: Plane; readonly check?: string }
  | { readonly caller: 'founder' };

export type RefusalStatus =
  | 'BAD_REQUEST'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'PRECONDITION_FAILED'
  | 'TOO_MANY_REQUESTS'
  | 'SERVICE_UNAVAILABLE'
  | 'TIMEOUT'
  | 'PAYLOAD_TOO_LARGE';

export const REFUSAL_HTTP_STATUS: Readonly<Record<RefusalStatus, number>> = Object.freeze({
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  PRECONDITION_FAILED: 412,
  TOO_MANY_REQUESTS: 429,
  SERVICE_UNAVAILABLE: 503,
  TIMEOUT: 408,
  PAYLOAD_TOO_LARGE: 413,
});

export type Refusals = Readonly<Record<string, RefusalStatus>>;

export interface InputCheck {
  readonly at: string | readonly string[];
  readonly says: string;
}

export interface ReplyCheck {
  readonly says: string;
  readonly holds: (reply: unknown) => boolean;
}

export function replyAccepted(record: Pick<ProcedureRecord, 'accept'>, reply: unknown): boolean {
  return Object.values(record.accept ?? {}).every((check) => check.holds(reply));
}

export interface ProcedureSample {
  readonly verdict: 'accept' | 'refuse';
  readonly input?: unknown;
  readonly by?: string;
}

export type ProcedureRecord<I extends z.ZodType = z.ZodType, O extends z.ZodType = z.ZodType> = (TrpcTransport | HttpTransport) & {
  readonly name: string;
  readonly service: ServingServiceName;
  readonly module?: string;
  readonly input: I;
  readonly output: O;
  readonly access: Access;
  readonly refusals: Refusals;
  readonly checks?: Readonly<Record<string, InputCheck>>;
  readonly outputChecks?: Readonly<Record<string, InputCheck>>;
  readonly accept?: Readonly<Record<string, ReplyCheck>>;
  readonly samples: readonly ProcedureSample[];
};

export const NO_INPUT = z.undefined();
const EMPTY_REFUSALS: Refusals = Object.freeze({});
const NO_INPUT_SAMPLES: readonly ProcedureSample[] = Object.freeze([{ verdict: 'accept' as const }]);

export type ProcedureInput<R extends ProcedureRecord> = z.input<R['input']>;
export type ProcedureOutput<R extends ProcedureRecord> = z.output<R['output']>;

type ProcedureSpecBase = (TrpcTransport | HttpTransport) & {
  readonly name: string;
  readonly service: ServingServiceName;
  readonly module?: string;
  readonly output: z.ZodType;
  readonly access: Access;
  readonly refusals?: Refusals;
  readonly checks?: Readonly<Record<string, InputCheck>>;
  readonly outputChecks?: Readonly<Record<string, InputCheck>>;
  readonly accept?: Readonly<Record<string, ReplyCheck>>;
};

type ProcedureSpec =
  | (ProcedureSpecBase & { readonly input?: undefined | typeof NO_INPUT; readonly samples?: readonly ProcedureSample[] })
  | (ProcedureSpecBase & { readonly input: z.ZodType; readonly samples: readonly ProcedureSample[] });

type DefinedProcedure<R extends ProcedureSpec> = Omit<R, 'input' | 'refusals' | 'samples'> & {
  readonly input: R['input'] extends z.ZodType ? R['input'] : typeof NO_INPUT;
  readonly refusals: R['refusals'] extends Refusals ? R['refusals'] : Refusals;
  readonly samples: readonly ProcedureSample[];
};

export function defineProcedure<const R extends ProcedureSpec>(record: R): DefinedProcedure<R>;
export function defineProcedure(record: ProcedureSpec): ProcedureRecord {
  const input = record.input ?? NO_INPUT;
  const refusals = record.refusals ?? EMPTY_REFUSALS;
  const samples = record.samples ?? (input === NO_INPUT ? NO_INPUT_SAMPLES : []);
  if (record.transport === 'http') {
    const inTemplate = [...record.path.matchAll(/:(?<name>[A-Za-z]\w*)/g)].map((m) => m.groups?.name ?? '').sort();
    const declared = Object.keys(record.params?.shape ?? {}).sort();
    if (inTemplate.join(',') !== declared.join(',')) {
      throw new Error(`${record.name}: route ${record.path} has parameters [${inTemplate}] but the record declares [${declared}]`);
    }
  }
  const verdicts = new Set(samples.map((s) => s.verdict));
  if (!verdicts.has('accept') || (input !== NO_INPUT && !verdicts.has('refuse'))) {
    throw new Error(`${record.name}: samples need at least one accepted input${input === NO_INPUT ? '' : ' and one refused input'}`);
  }
  for (const name of Object.keys(record.checks ?? {})) {
    if (!samples.some((s) => s.verdict === 'refuse' && s.by === name))
      throw new Error(`${record.name}: no sample is refused by input check ${name}`);
  }
  for (const s of samples) {
    if (s.by !== undefined && (s.verdict !== 'refuse' || record.checks?.[s.by] === undefined)) {
      throw new Error(`${record.name}: a sample names ${s.by}, which is not a refusing input check of this record`);
    }
  }
  return Object.freeze({ ...record, input, refusals, samples });
}

export function routePath(record: HttpTransport, params: Readonly<Record<string, string>>): string {
  return record.path.replace(/:([A-Za-z]\w*)/g, (_, name: string) => {
    const value = params[name];
    if (value === undefined) throw new Error(`route ${record.path} needs :${name}`);
    return encodeURIComponent(value);
  });
}

export function procedureJsonSchema(record: ProcedureRecord): Record<string, unknown> {
  const reach =
    record.transport === 'trpc'
      ? { transport: 'trpc', kind: record.kind, path: record.path }
      : { transport: 'http', method: record.method, path: record.path };
  return {
    service: record.service,
    ...(record.module === undefined ? {} : { module: record.module }),
    ...reach,
    ...(record.transport === 'http' && record.params ? { params: strictJsonSchema(`${record.name}.params`, record.params, 'input') } : {}),
    access: record.access,
    refusals: record.refusals,
    ...inputJsonSchema(record),
    output: outputJsonSchema(record),
    ...(record.checks === undefined ? {} : { checks: record.checks }),
    ...(record.outputChecks === undefined ? {} : { outputChecks: record.outputChecks }),
    ...(record.accept === undefined
      ? {}
      : { accept: Object.fromEntries(Object.entries(record.accept).map(([name, check]) => [name, check.says])) }),
    samples: record.samples.map((sample) => ({
      verdict: sample.verdict,
      ...(sample.by === undefined ? {} : { by: sample.by }),
      ...('input' in sample && sample.input !== undefined ? { input: sample.input } : {}),
    })),
  };
}

function namedAt(checks: Readonly<Record<string, InputCheck>> | undefined): Map<string, string> {
  return new Map(
    Object.entries(checks ?? {}).flatMap(([name, check]) =>
      (typeof check.at === 'string' ? [check.at] : check.at).map((at) => [at, name] as const),
    ),
  );
}

function unnamed(findings: readonly PortabilityFinding[], named: Map<string, string>, side: string): PortabilityFinding[] {
  const used = new Set<string>();
  const left = findings.filter((f) => {
    if ((f.construct !== REFINEMENT && f.construct !== REWRITTEN_CHECK) || !named.has(f.at)) return true;
    used.add(f.at);
    return false;
  });
  const stale = [...named]
    .filter(([at]) => !used.has(at))
    .map(([at, name]) => ({ at, construct: `${side} check ${name} names no refinement here` }));
  return [...left, ...stale];
}

function outputJsonSchema(record: ProcedureRecord): Record<string, unknown> {
  const left = unnamed(portabilityFindings(record.output, 'output', 'output'), namedAt(record.outputChecks), 'output');
  const label = `${record.name}.output`;
  if (left.length > 0)
    throw new SchemaNotPortableError(
      label,
      left.map((f) => ({ ...f, at: f.at.replace(/^output/, label) })),
    );
  return exportJsonSchema(record.output, 'output');
}

function inputJsonSchema(record: ProcedureRecord): Record<string, unknown> {
  if (record.input === NO_INPUT) return { input: null };
  const optional = record.input instanceof z.ZodOptional;
  const present = record.input instanceof z.ZodOptional ? record.input.unwrap() : record.input;
  const left = unnamed(portabilityFindings(present, 'input', 'input'), namedAt(record.checks), 'input');
  if (left.length > 0) throw new SchemaNotPortableError(`${record.name}.input`, left);
  const schema: Record<string, unknown> = exportJsonSchema(present, 'input');
  return optional ? { inputOptional: true, input: schema } : { input: schema };
}

export function procedureSchemaFiles(records: readonly ProcedureRecord[]): Record<string, string> {
  const names = records.map((r) => r.name);
  if (new Set(names).size !== names.length) throw new Error(`two records share a name: ${names.join(', ')}`);
  const sorted = [...records].sort((a, b) => a.name.localeCompare(b.name));
  const services = [...new Set(sorted.map((r) => r.service))].sort();
  return Object.fromEntries(
    services.map((service) => {
      const byName = Object.fromEntries(sorted.filter((r) => r.service === service).map((r) => [r.name, procedureJsonSchema(r)]));
      const text = `${JSON.stringify({ $comment: 'Written by `procedures:write`; held by its drift test. Do not edit by hand.', procedures: byName }, null, 2)}\n`;
      return [`${service}.schema.json`, text];
    }),
  );
}
