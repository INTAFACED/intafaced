import {
  TRPCError,
  type AnyTRPCRouter,
  type TRPCCreateRouterOptions,
  type TRPCMutationProcedure,
  type TRPCQueryProcedure,
} from '@trpc/server';
import type { z } from 'zod';
import type { Principal } from '@intafaced/auth';
import { NO_INPUT, type Access, type ProcedureRecord, type RefusalStatus, type TrpcTransport } from './procedure.js';
import {
  anyScopeProcedure,
  protectedProcedure,
  publicJurisdictionProcedure,
  publicProcedure,
  router,
  personProcedure,
  scopedProcedure,
  serviceProcedureFor,
  signedInProcedure,
  type Context,
  type ServiceCheck,
} from './trpc.js';

export type FounderGuard = Pick<typeof protectedProcedure, '_def'>;
const asBuilder = (guard: FounderGuard) => guard as typeof protectedProcedure;

export type ServiceParts =
  | RefusalOf
  | {
      readonly refusalOf: RefusalOf;
      readonly founder?: FounderGuard;
      readonly checks?: Readonly<Record<string, ServiceCheck>>;
    };

const partsOf = (parts: ServiceParts) =>
  typeof parts === 'function' ? { refusalOf: parts, founder: undefined, checks: undefined } : parts;

type HandlerContext<A extends Access> = A extends { readonly caller: 'founder' }
  ? Context & { principal: Principal; founderUserId: string }
  : A extends { readonly caller: 'scope' | 'anyScope' | 'signedIn' | 'person' }
    ? Context & { principal: Principal }
    : Context;

export type RecordHandler<R extends ProcedureRecord> = (args: {
  ctx: HandlerContext<R['access']>;
  input: z.output<R['input']>;
  signal?: AbortSignal | undefined;
}) => Promise<Answer<z.input<R['output']>>> | Answer<z.input<R['output']>>;

export type Answer<T> = T extends string | number | boolean | bigint | symbol | null | undefined | Date
  ? T
  : T extends readonly (infer E)[]
    ? readonly Answer<E>[]
    : T extends object
      ? { readonly [K in keyof T]: Answer<T[K]> }
      : T;

export type RefusalOf = (err: unknown) => { readonly code: string; readonly error: TRPCError } | undefined;

export class UndeclaredRefusalError extends Error {
  readonly record: string;
  readonly code: string;
  constructor(sent: {
    readonly record: string;
    readonly code: string;
    readonly status: string;
    readonly declared: RefusalStatus | undefined;
  }) {
    super(
      `${sent.record} refused ${sent.code} as ${sent.status}, but its record ${sent.declared === undefined ? 'does not list it' : `says ${sent.declared}`}`,
    );
    this.name = 'UndeclaredRefusalError';
    this.record = sent.record;
    this.code = sent.code;
  }
}

function guardFor(
  name: string,
  access: Access,
  {
    founder,
    checks,
  }: { readonly founder?: FounderGuard | undefined; readonly checks?: Readonly<Record<string, ServiceCheck>> | undefined },
) {
  switch (access.caller) {
    case 'public':
      return publicProcedure;
    case 'jurisdiction':
      return publicJurisdictionProcedure(access.module, access.plane);
    case 'scope':
      return scopedProcedure(access.scope, {
        ...(access.module === undefined ? {} : { module: access.module }),
        ...(access.plane === undefined ? {} : { plane: access.plane }),
        ...(access.tier === undefined ? {} : { tier: access.tier }),
        ...(access.person === undefined ? {} : { person: access.person }),
        ...(access.ownSession === undefined ? {} : { ownSession: access.ownSession }),
        ...(access.keys === undefined ? {} : { keys: access.keys }),
        ...(access.check === undefined ? {} : { check: checkFor(name, access.check, checks) }),
      });
    case 'anyScope':
      return anyScopeProcedure(access.scopes, {
        ...(access.module === undefined ? {} : { module: access.module }),
        ...(access.plane === undefined ? {} : { plane: access.plane }),
        ...(access.check === undefined ? {} : { check: checkFor(name, access.check, checks) }),
      });
    case 'service':
      return serviceProcedureFor(access.callers, access.forbidden === undefined ? {} : { forbidden: access.forbidden });
    case 'person':
      return personProcedure(access.scope ?? null, {
        ...(access.module === undefined ? {} : { module: access.module }),
        ...(access.plane === undefined ? {} : { plane: access.plane }),
        ...(access.tier === undefined ? {} : { tier: access.tier }),
        ...(access.check === undefined ? {} : { check: checkFor(name, access.check, checks) }),
      });
    case 'signedIn':
      return signedInProcedure({
        ...(access.module === undefined ? {} : { module: access.module }),
        ...(access.plane === undefined ? {} : { plane: access.plane }),
        ...(access.check === undefined ? {} : { check: checkFor(name, access.check, checks) }),
      });
    case 'founder':
      if (founder === undefined) throw new Error(`${name} is founder-only: mount it with the service's founder guard`);
      return asBuilder(founder);
  }
}

function checkFor(name: string, check: string, checks: Readonly<Record<string, ServiceCheck>> | undefined): ServiceCheck {
  const found = checks?.[check];
  if (found === undefined) throw new Error(`${name} names the check ${check}: mount it with the service's checks`);
  return found;
}

function publicOutputParser(schema: z.ZodType): (value: unknown) => unknown {
  const cache = new WeakMap<object, unknown>();
  return (value: unknown) => {
    if (value === null || typeof value !== 'object' || !Object.isFrozen(value)) {
      return schema.parse(value);
    }
    if (cache.has(value)) return cache.get(value);
    const parsed = schema.parse(value);
    if (parsed !== null && typeof parsed === 'object') Object.freeze(parsed);
    cache.set(value, parsed);
    return parsed;
  };
}

export function mountRecord<const R extends TrpcRecord>(record: R, handler: RecordHandler<R>, parts: ServiceParts): MountedProcedure<R>;
export function mountRecord(
  record: ProcedureRecord,
  handler: RecordHandler<ProcedureRecord>,
  parts: ServiceParts,
): TRPCQueryProcedure<Def<ProcedureRecord>> | TRPCMutationProcedure<Def<ProcedureRecord>>;
export function mountRecord(record: ProcedureRecord, handler: RecordHandler<ProcedureRecord>, parts: ServiceParts) {
  if (record.transport !== 'trpc') throw new Error(`${record.name} is a plain HTTP door; mount it with its HTTP adapter`);
  const given = partsOf(parts);
  const guarded = guardFor(record.name, record.access, given);
  const typed = record.input === NO_INPUT ? guarded : guarded.input(record.input);
  const withOutput = record.access.caller === 'public' ? typed.output(publicOutputParser(record.output)) : typed.output(record.output);
  const resolve = async ({ ctx, input, signal }: { ctx: Context; input: unknown; signal?: AbortSignal | undefined }) => {
    try {
      return await handler({ ctx, input, signal });
    } catch (err) {
      const refusal = given.refusalOf(err);
      if (refusal === undefined) throw err;
      const declared = record.refusals[refusal.code];
      if (declared !== refusal.error.code && process.env.PROCEDURE_REFUSALS_STRICT === '1') {
        throw new UndeclaredRefusalError({ record: record.name, code: refusal.code, status: refusal.error.code, declared });
      }
      throw refusal.error;
    }
  };
  return record.kind === 'query' ? withOutput.query(resolve) : withOutput.mutation(resolve);
}

type HandlerMap<Rs extends readonly ProcedureRecord[]> = { [R in Rs[number] as R['name']]: RecordHandler<R> };

type TrpcRecord = ProcedureRecord & TrpcTransport;
type CallerInput<R extends ProcedureRecord> = R['input'] extends typeof NO_INPUT ? void : z.input<R['input']>;
type Def<R extends ProcedureRecord> = { input: CallerInput<R>; output: z.output<R['output']>; meta: unknown };
type MountedProcedure<R extends ProcedureRecord> = R extends { kind: 'mutation' }
  ? TRPCMutationProcedure<Def<R>>
  : TRPCQueryProcedure<Def<R>>;
type Nest<P extends string, V> = P extends `${infer Head}.${infer Tail}` ? { [K in Head]: Nest<Tail, V> } : { [K in P]: V };
type Merge<U> = (U extends unknown ? (x: U) => void : never) extends (x: infer I) => void ? I : never;
export type RecordRouterShape<Rs extends readonly ProcedureRecord[]> = Merge<
  { [I in keyof Rs]: Rs[I] extends TrpcRecord ? Nest<Rs[I]['path'], MountedProcedure<Rs[I]>> : never }[number]
>;
type RecordRouter<Rs extends readonly ProcedureRecord[]> = ReturnType<typeof router<RecordRouterShape<Rs> & TRPCCreateRouterOptions>>;

type Mounted = ReturnType<typeof mountRecord>;
interface Tree {
  [key: string]: Tree | Mounted;
}
const isTree = (node: Tree | Mounted): node is Tree => !('_def' in node);

export function mountRecords<const Rs extends readonly ProcedureRecord[]>(
  records: Rs,
  handlers: NoInfer<HandlerMap<Rs>>,
  parts: ServiceParts,
): RecordRouter<Rs>;
export function mountRecords(records: readonly ProcedureRecord[], handlers: object, parts: ServiceParts): AnyTRPCRouter {
  const byName = new Map<string, RecordHandler<ProcedureRecord>>(Object.entries(handlers));
  const names = new Set(records.map((r) => r.name));
  for (const name of byName.keys()) if (!names.has(name)) throw new Error(`handler ${name} has no record`);
  const tree: Tree = {};
  for (const record of records) {
    const handler = byName.get(record.name);
    if (handler === undefined) throw new Error(`record ${record.name} has no handler`);
    if (record.transport !== 'trpc') throw new Error(`${record.name} is not a tRPC record`);
    const segments = record.path.split('.');
    const leaf = segments.pop();
    if (leaf === undefined) throw new Error(`${record.name} has an empty path`);
    let node = tree;
    for (const part of segments) {
      const child = node[part] ?? {};
      if (!isTree(child)) throw new Error(`${record.path} mounts under the procedure ${part}`);
      node[part] = child;
      node = child;
    }
    if (node[leaf] !== undefined) throw new Error(`two records mount ${record.path}`);
    node[leaf] = mountRecord(record, handler, parts);
  }
  return router(tree);
}

export { TRPCError };
