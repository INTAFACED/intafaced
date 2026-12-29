import type { ZodType } from 'zod';
import { $ZodCheckMinLength, type $ZodType } from 'zod/v4/core';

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
  def: {
    type?: string;
    check?: string;
    when?: ((payload: Payload) => boolean) | undefined;
    fn?: (value: unknown) => unknown;
    pattern?: unknown;
    format?: string;
    value?: unknown;
    inclusive?: boolean;
    minimum?: number;
    maximum?: number;
  };
  traits?: ReadonlySet<string>;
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
  discriminator?: string;
  unionFallback?: boolean;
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
      const { discriminator: named } = def,
        told = named === undefined ? null : waysBy(def.options!, named);
      // Where a field says which way it is, only that one is tried. A value that two ways claim is zod's to refuse.
      if (named !== undefined)
        return told && !def.unionFallback && [...told.values()].every((of) => of.length === 1) ? byField(named, told) : null;
      // The first way that fits. Where only one may fit, zod looks for itself.
      if (def.inclusive === false) return null;
      for (const key of sharedKeys(def.options!)) {
        const ways = waysBy(def.options!, key);
        if (ways && ways.size > 1) return byField(key, ways);
      }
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

/** The fields that every way has. None where a way is no object. */
function sharedKeys(options: readonly $ZodType[]): string[] {
  if (options.length < 2 || !options.every((one) => defOf(one).type === 'object')) return [];
  const [first, ...others] = options.map((one) => defOf(one).shape!);
  return Object.keys(first!).filter((key) => others.every((shape) => Object.hasOwn(shape, key)));
}

/** Which ways may fit for each value of one field, in their order. Null: some way doesn't list its values for it, or may go without it. */
function waysBy(options: readonly $ZodType[], key: string): Map<unknown, Read[]> | null {
  const ways = new Map<unknown, Read[]>();
  for (const option of options) {
    const { type, shape } = defOf(option),
      field = type === 'object' && Object.hasOwn(shape!, key) ? shape![key]! : null,
      kind = field && defOf(field).type,
      values: ReadonlySet<unknown> | undefined = field?._zod.values;
    if ((kind !== 'literal' && kind !== 'enum') || !values || values.has(undefined)) return null;
    for (const value of values) ways.set(value, [...(ways.get(value) ?? []), readerOf(option)]);
  }
  return ways;
}

const byField =
  (key: string, ways: ReadonlyMap<unknown, readonly Read[]>): Read =>
  (v) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return NOT;
    const may = ways.get((v as Record<string, unknown>)[key]);
    if (may)
      for (const way of may) {
        const got = way(v);
        if (got !== NOT) return got;
      }
    return NOT;
  };

/** An object as text brings it, with nothing on it that a list of its names would not show. */
const isPlain = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && Object.getPrototypeOf(v) === Object.prototype && !Object.getOwnPropertySymbols(v).length;

/** One field of an object. Most hold a plain word, a known one or nothing at all, and the object sees that without asking a reader. */
interface Field {
  /** It may hold undefined, or null. */
  empty: boolean;
  nil: boolean;
  /** What `typeof` says of each value that is right as it is, and the values that are. */
  plain: 'string' | 'boolean' | null;
  values: ReadonlySet<unknown> | null;
  /** Everything else. */
  read: Read;
}
function fieldOf(schema: $ZodType): Field {
  let [empty, nil, inner] = [false, false, schema];
  const free = (): boolean => !defOf(inner).checks?.length && !inner._zod.traits.has('$ZodCheck') && !defOf(inner).coerce;
  for (; free(); inner = defOf(inner).innerType!) {
    const { type, innerType } = defOf(inner);
    if (type === 'nullable') nil = true;
    else if (type === 'optional' && innerType!._zod.optin === undefined && !inner._zod.traits.has('$ZodExactOptional')) empty = true;
    else break;
  }
  const { type } = defOf(inner);
  return {
    empty,
    nil,
    plain: free() && (type === 'string' || type === 'boolean') ? type : null,
    values: (free() && (type === 'enum' || type === 'literal') && (inner._zod.values as ReadonlySet<unknown> | undefined)) || null,
    read: readerOf(inner),
  };
}

function objectOf(shape: Readonly<Record<string, $ZodType>>, catchall: $ZodType | undefined): Read | null {
  const keys = Object.keys(shape),
    strict = catchall !== undefined && defOf(catchall).type === 'never',
    known = new Set(keys);
  if ((catchall && !strict) || Object.getOwnPropertySymbols(shape).length || known.has('__proto__')) return null;
  const fields: (Field & { key: string; may: boolean })[] = [];
  for (const key of keys) {
    const { optin, optout } = shape[key]!._zod,
      may = optin === 'optional' && optout === 'optional';
    // A default, or another way to stand for a field that is missing.
    if (!may && optin !== undefined) return null;
    fields.push({ key, may, ...fieldOf(shape[key]!) });
  }
  return (v) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return NOT;
    const from = v as Record<string, unknown>,
      out: Record<string, unknown> = {};
    for (const { key, may, empty, nil, plain, values, read } of fields) {
      const is = from[key];
      if (is === undefined && !(key in from)) {
        if (may) continue;
        return NOT;
      }
      if (typeof is === plain || (is === null && nil) || (is === undefined && empty) || values?.has(is)) out[key] = is;
      else if ((out[key] = read(is)) === NOT) return NOT;
    }
    if (strict) for (const key in from) if (!known.has(key)) return NOT;
    return out;
  };
}

/** The formats whose whole rule is their pattern. Others, such as an address on the web, ask more or change the text. */
const BY_PATTERN = ['$ZodCheckRegex', '$ZodISODateTime', '$ZodISODate', '$ZodISOTime', '$ZodISODuration'];
/** Zod asks a rule on a length only where there is one. A text and a list always have one. */
const HAS_LENGTH = new $ZodCheckMinLength({ check: 'min_length', minimum: 0 })._zod.def.when;

/** The rule as a plain question about the value, with zod's own answer. Null: only zod knows, or the rule may change the value. */
function questionOf(rule: Rule, type: string): ((value: unknown) => unknown) | null {
  const { def } = rule,
    { value: bound, inclusive, minimum = NaN, maximum = NaN, pattern } = def;
  if (def.check === 'min_length' || def.check === 'max_length') {
    if (def.when !== HAS_LENGTH || (type !== 'string' && type !== 'array')) return null;
    const zod = (value: unknown): boolean => {
      const payload: Payload = { value, issues: [] };
      rule.check(payload);
      return !payload.issues.length;
    };
    // Zod counts signs, and one sign is one or two of a text's units: where that could matter, it counts itself.
    if (def.check === 'max_length') return (v) => (v as string).length <= maximum || zod(v);
    const enough = minimum <= 1 ? minimum : minimum * 2;
    return (v) => (v as string).length >= enough || zod(v);
  }
  if (def.when) return null;
  if (def.type === 'custom') return def.fn ?? null;
  switch (def.check) {
    case 'string_format':
      if (!(pattern instanceof RegExp) || !BY_PATTERN.some((one) => rule.traits?.has(one))) return null;
      return (v) => {
        pattern.lastIndex = 0;
        return pattern.test(v as string);
      };
    case 'number_format':
      return def.format === 'safeint' ? Number.isSafeInteger : null;
    case 'greater_than':
      return typeof bound !== 'number' ? null : inclusive ? (v) => (v as number) >= bound : (v) => (v as number) > bound;
    case 'less_than':
      return typeof bound !== 'number' ? null : inclusive ? (v) => (v as number) <= bound : (v) => (v as number) < bound;
    default:
      return null;
  }
}

function make(schema: $ZodType): Read {
  const { _zod } = schema,
    type = typeOf(schema);
  if (!type) return byZod(schema);
  // A format, such as a date, is a check of its own and stands first, as in zod.
  const rules: Rule[] = (defOf(schema).checks ?? []).map((c) => c._zod);
  if (_zod.traits.has('$ZodCheck') && 'check' in _zod) rules.unshift(_zod as Rule);
  if (!rules.length) return type;
  const { type: name } = defOf(schema),
    asked = rules.map((rule) => ({ rule, question: questionOf(rule, name) })),
    only = asked.length === 1 && name === 'string' ? asked[0]!.question : null;
  if (only)
    return (v) => {
      if (typeof v !== 'string') return NOT;
      const said = only(v);
      return said && !(said instanceof Promise) ? v : NOT;
    };
  return (value) => {
    let is = type(value);
    if (is === NOT) return NOT;
    let payload: Payload | null = null;
    for (const { rule, question } of asked) {
      if (question) {
        const said = question(is);
        if (!said || said instanceof Promise) return NOT;
        continue;
      }
      payload ??= { value: is, issues: [] };
      if (rule.def.when && !rule.def.when(payload)) continue;
      if (rule.check(payload) instanceof Promise || payload.issues.length) return NOT;
      is = payload.value;
    }
    return is;
  };
}

const made = new WeakMap<$ZodType, Read>();
function readerOf(schema: $ZodType): Read {
  let read = made.get(schema);
  if (!read) {
    // A type that holds itself: zod reads the inner one.
    made.set(schema, byZod(schema));
    made.set(schema, (read = make(schema)));
  }
  return read;
}

/** What `schema.safeParse(value)` says, sooner when the value is right. */
export function readFast<T>(schema: ZodType<T>, value: unknown): { success: true; data: T } | { success: false } {
  const got = readerOf(schema)(value);
  return got === NOT ? schema.safeParse(value) : { success: true, data: got as T };
}
