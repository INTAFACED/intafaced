import type { ZodType } from 'zod';
import type { $ZodType } from 'zod/v4/core';

/**
 * Reads an answer by a schema the way zod does, without zod's own bookkeeping for each field. This page may not make code out of text
 * (`script-src 'self'`), so zod runs in its slow form here, and an account with months of trading brings some hundred thousand fields.
 *
 * It only ever says "this is right", and what it then gives back is what zod would. Whatever it doesn't know (a transform, a default) it lets
 * zod read, and whatever isn't right it leaves to zod altogether, so a refusal stays zod's own.
 */
const NOT: unique symbol = Symbol('not right, or not for this reader');
type Read = (value: unknown) => unknown;

type Payload = Parameters<$ZodType['_zod']['run']>[0];
/** One of a type's own rules. `fn`: it is a plain question about the value (`refine`). */
interface Rule {
  def: { type?: string; when?: ((payload: Payload) => boolean) | undefined; fn?: (value: unknown) => unknown };
  check(payload: Payload): unknown;
}
/** What zod keeps about a type, as far as this reader looks at it. */
interface Def {
  type: string;
  checks?: readonly { _zod: Rule }[] | undefined;
  coerce?: boolean;
  shape?: Readonly<Record<string, $ZodType>>;
  catchall?: $ZodType;
  element?: $ZodType;
  innerType?: $ZodType;
  options?: readonly $ZodType[];
  inclusive?: boolean;
  keyType?: $ZodType;
  valueType?: $ZodType;
  mode?: string;
  partial?: boolean;
}
const defOf = (schema: $ZodType): Def => schema._zod.def as Def;

/** Zod itself, for one value inside an answer. */
const byZod =
  ({ _zod }: $ZodType): Read =>
  (value) => {
    const read = _zod.run({ value, issues: [] }, { async: false });
    return read instanceof Promise || read.issues.length ? NOT : read.value;
  };

/** What a type says about a value, before its own checks. Null: this reader doesn't know the type. */
function typeOf(schema: $ZodType): Read | null {
  const { traits } = schema._zod,
    values: ReadonlySet<unknown> | undefined = schema._zod.values,
    def = defOf(schema);
  if (def.coerce) return null;
  switch (def.type) {
    case 'string':
      return (v) => (typeof v === 'string' ? v : NOT);
    case 'number':
      return (v) => (typeof v === 'number' && Number.isFinite(v) ? v : NOT);
    case 'boolean':
      return (v) => (typeof v === 'boolean' ? v : NOT);
    case 'null':
      return (v) => (v === null ? v : NOT);
    case 'any':
    case 'unknown':
      return (v) => v;
    case 'enum':
    case 'literal':
      return values ? (v) => (values.has(v) ? v : NOT) : null;
    case 'nullable': {
      const inner = readerOf(def.innerType!);
      return (v) => (v === null ? v : inner(v));
    }
    case 'optional': {
      if (def.innerType!._zod.optin !== undefined || traits.has('$ZodExactOptional')) return null;
      const inner = readerOf(def.innerType!);
      return (v) => (v === undefined ? v : inner(v));
    }
    case 'array': {
      const inner = readerOf(def.element!);
      return (v) => {
        if (!Array.isArray(v)) return NOT;
        const n = v.length,
          out: unknown[] = Array(n);
        for (let i = 0; i < n; i++) if ((out[i] = inner(v[i])) === NOT) return NOT;
        return out;
      };
    }
    case 'object':
      return objectOf(def.shape!, def.catchall);
    case 'union': {
      // The first way that fits. Where only one may fit, or a field says which one it is, zod looks for itself.
      if (def.inclusive === false) return null;
      const ways = def.options!.map(readerOf);
      return (v) => {
        for (const way of ways) {
          const got = way(v);
          if (got !== NOT) return got;
        }
        return NOT;
      };
    }
    case 'record': {
      const key = def.keyType!,
        { type, coerce, checks } = defOf(key);
      if (type !== 'string' || coerce || checks?.length || key._zod.traits.has('$ZodCheck') || def.mode || def.partial) return null;
      const inner = readerOf(def.valueType!),
        zod = byZod(schema);
      return (v) => {
        if (!isPlain(v)) return zod(v);
        const out: Record<string, unknown> = {};
        for (const name of Object.keys(v)) {
          if (name === '__proto__') continue;
          const got = inner(v[name]);
          if (got === NOT) return NOT;
          out[name] = got;
        }
        return out;
      };
    }
    default:
      return null;
  }
}

/** An object as text brings it, with nothing on it that a list of its names would not show. */
const isPlain = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && Object.getPrototypeOf(v) === Object.prototype && !Object.getOwnPropertySymbols(v).length;

function objectOf(shape: Readonly<Record<string, $ZodType>>, catchall: $ZodType | undefined): Read | null {
  const keys = Object.keys(shape),
    strict = catchall !== undefined && defOf(catchall).type === 'never',
    known = new Set(keys);
  if ((catchall && !strict) || Object.getOwnPropertySymbols(shape).length || known.has('__proto__')) return null;
  const fields: { key: string; read: Read; may: boolean }[] = [];
  for (const key of keys) {
    const { optin, optout } = shape[key]!._zod,
      may = optin === 'optional' && optout === 'optional';
    // A default, or another way to stand for a field that is missing.
    if (!may && optin !== undefined) return null;
    fields.push({ key, read: readerOf(shape[key]!), may });
  }
  return (v) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return NOT;
    const from = v as Record<string, unknown>,
      out: Record<string, unknown> = {};
    for (const { key, read, may } of fields) {
      const is = from[key];
      if (is === undefined && !(key in from)) {
        if (may) continue;
        return NOT;
      }
      const got = read(is);
      if (got === NOT) return NOT;
      out[key] = got;
    }
    if (strict) for (const key in from) if (!known.has(key)) return NOT;
    return out;
  };
}

function make(schema: $ZodType): Read {
  const { _zod } = schema,
    type = typeOf(schema);
  if (!type) return byZod(schema);
  // A format, such as a date, is a check of its own and stands first, as in zod.
  const rules: Rule[] = (defOf(schema).checks ?? []).map((c) => c._zod);
  if (_zod.traits.has('$ZodCheck') && 'check' in _zod) rules.unshift(_zod as Rule);
  if (!rules.length) return type;
  return (value) => {
    const is = type(value);
    if (is === NOT) return NOT;
    let payload: Payload | null = null;
    for (const rule of rules) {
      const { type: kind, when, fn } = rule.def;
      if (!when && fn && !payload && kind === 'custom') {
        const said = fn(is);
        if (!said || said instanceof Promise) return NOT;
        continue;
      }
      payload ??= { value: is, issues: [] };
      if (when && !when(payload)) continue;
      if (rule.check(payload) instanceof Promise || payload.issues.length) return NOT;
    }
    return payload ? payload.value : is;
  };
}

const made = new WeakMap<$ZodType, Read>();
function readerOf(schema: $ZodType): Read {
  let read = made.get(schema);
  if (!read) made.set(schema, (read = make(schema)));
  return read;
}

/** What `schema.safeParse(value)` says, sooner when the value is right. */
export function readFast<T>(schema: ZodType<T>, value: unknown): { success: true; data: T } | { success: false } {
  const got = readerOf(schema)(value);
  return got === NOT ? schema.safeParse(value) : { success: true, data: got as T };
}
