import { z } from 'zod';

/**
 * The language-neutral form of a record's schema, refusing what JSON Schema cannot say.
 *
 * `z.toJSONSchema` throws on a transform but silently ERASES other meaning (checked on zod 4.6.7): a `.refine` or
 * `.superRefine` disappears, an optional root input becomes a required object, and `z.unknown()` becomes `{}` (accept
 * anything). A Rust service built from that export would accept what the TypeScript service refuses. So every construct
 * is checked first, and one that the export would erase or cannot express is a named refusal, never a looser schema.
 * A refinement the record names in `checks` is carried by name instead (`procedure.ts`).
 *
 * `.trim()` is erased too: zod trims first and then checks the trimmed text, while the plain export applies `maxLength`,
 * `minLength` and a format's pattern to the text as sent, so a remark at its limit with a space around it is accepted by
 * the record and refused by the export. `exportJsonSchema` writes each check after a trim as a pattern over the
 * whole text (`^\s*(...)\s*$`), which says exactly "the trimmed text holds"; one no pattern can say is a finding
 * (`REWRITTEN_CHECK`) the record names in `checks`, like a refinement.
 */

export interface PortabilityFinding {
  /** Where in the schema, as a dotted path from the record's input or output. */
  readonly at: string;
  /** What the export cannot carry. */
  readonly construct: string;
}

/** The construct name a refinement finding carries; `procedure.ts` matches it against the record's input `checks`. */
export const REFINEMENT = '.refine/.superRefine (a TypeScript predicate the export drops)';

export class SchemaNotPortableError extends Error {
  constructor(
    readonly label: string,
    readonly findings: readonly PortabilityFinding[],
  ) {
    super(`${label} cannot be exported without losing meaning: ${findings.map((f) => `${f.at} (${f.construct})`).join('; ')}`);
    this.name = 'SchemaNotPortableError';
  }
}

const REFUSED_TYPES: Readonly<Partial<Record<z.core.$ZodTypes['_zod']['def']['type'], string>>> = {
  transform: 'transform (a value computed in TypeScript)',
  custom: 'z.custom (a TypeScript predicate)',
  date: 'Date object (not JSON)',
  bigint: 'bigint (not JSON)',
  map: 'Map (not JSON)',
  set: 'Set (not JSON)',
  promise: 'promise',
  function: 'function',
  symbol: 'symbol',
  undefined: 'undefined',
  void: 'void',
  nan: 'NaN',
  file: 'file',
  catch: '.catch (a fallback value on failure)',
  prefault: '.prefault (a value filled before parsing)',
  success: 'z.success',
  any: 'z.any (no shape: accepts anything)',
  unknown: 'z.unknown (no shape: accepts anything)',
  intersection: 'intersection (merge semantics differ by generator)',
};

/**
 * Any JSON value, declared on purpose: a stored document whose shape the service does not fix (a proposal's body). zod's
 * own `z.json()`, which the export writes whole (a recursive `anyOf` of the six JSON kinds), so nothing is erased.
 * `z.unknown()` stays refused: it says nothing about the value at all.
 */
export const jsonValueSchema = z.json();
export type JsonValue = z.infer<typeof jsonValueSchema>;

/** Regex features the JSON Schema dialect (ECMA-262) has and Rust's `regex` crate does not. */
const NON_PORTABLE_REGEX = /\(\?<?[=!]|\\[1-9]|\\k</;

/** Every zod schema is one of zod's own `$ZodTypes`; this lets the walk switch on the definition's `type`. */
function known(schema: z.core.$ZodType): schema is z.core.$ZodTypes {
  return typeof schema._zod.def.type === 'string';
}

interface Walk {
  readonly at: string;
  readonly io: 'input' | 'output';
  readonly root: boolean;
  readonly out: PortabilityFinding[];
  /** The `z.lazy` schemas the walk is inside: met again, it is recursion, which the export writes as a `$ref`. */
  readonly inside: ReadonlySet<z.core.$ZodType>;
}

function walk(schema: z.core.$ZodType, w: Walk): void {
  const next = (child: z.core.$ZodType, at: string, root = false) => walk(child, { ...w, at, root });
  for (const construct of afterRewriteFindings(schema)) w.out.push({ at: w.at, construct });
  for (const check of schema._zod.def.checks ?? []) {
    const c = check._zod.def;
    if (c.check === 'custom') w.out.push({ at: w.at, construct: REFINEMENT });
    if ('pattern' in c && c.pattern instanceof RegExp && NON_PORTABLE_REGEX.test(c.pattern.source)) {
      w.out.push({ at: w.at, construct: `regex /${c.pattern.source}/ uses lookaround or backreferences (not in Rust regex)` });
    }
  }
  if (!known(schema)) {
    w.out.push({ at: w.at, construct: 'a schema zod does not name' });
    return;
  }
  const def = schema._zod.def;
  const refused = REFUSED_TYPES[def.type];
  if (refused !== undefined) {
    w.out.push({ at: w.at, construct: refused });
    return;
  }
  switch (def.type) {
    case 'lazy':
      // A forward reference or a recursive tree: the export writes the one it points to (a cycle as `$defs` and `$ref`),
      // exactly, so the walk checks what it points to, once per cycle.
      if (!w.inside.has(schema)) walk(def.getter(), { ...w, inside: new Set([...w.inside, schema]) });
      return;
    case 'object': {
      for (const [key, value] of Object.entries(def.shape)) next(value, `${w.at}.${key}`);
      const catchall = def.catchall;
      if (catchall !== undefined && catchall._zod.def.type !== 'never') {
        w.out.push({ at: w.at, construct: `.passthrough/.catchall(${catchall._zod.def.type}) (unknown keys kept as-is)` });
      }
      return;
    }
    case 'array':
      next(def.element, `${w.at}[]`);
      return;
    case 'union':
      def.options.forEach((option, i) => next(option, `${w.at}|${i}`));
      return;
    case 'tuple':
      def.items.forEach((item, i) => next(item, `${w.at}[${i}]`));
      if (def.rest) next(def.rest, `${w.at}[...]`);
      return;
    case 'record':
      next(def.keyType, `${w.at}{key}`);
      next(def.valueType, `${w.at}{value}`);
      return;
    case 'optional':
      if (w.root) w.out.push({ at: w.at, construct: 'optional root (the whole input may be absent; the export says a required object)' });
      next(def.innerType, w.at);
      return;
    case 'nullable':
    case 'readonly':
    case 'nonoptional':
    case 'default':
      next(def.innerType, w.at, w.root);
      return;
    case 'pipe':
      next(w.io === 'input' ? def.in : def.out, w.at, w.root);
      return;
    default:
      // string, number, int, boolean, null, literal, enum, never, template_literal: JSON Schema carries them whole.
      return;
  }
}

/** Every construct in `schema` the language-neutral export would erase or cannot express. Empty when it is portable. */
export function portabilityFindings(schema: z.core.$ZodType, io: 'input' | 'output', label: string = io): PortabilityFinding[] {
  const out: PortabilityFinding[] = [];
  walk(schema, { at: label, io, root: true, out, inside: new Set() });
  return out;
}

/** JSON Schema (draft 2020-12) for `schema`, or `SchemaNotPortableError` naming every construct it would lose. */
export function strictJsonSchema(label: string, schema: z.core.$ZodType, io: 'input' | 'output'): Record<string, unknown> {
  const findings = portabilityFindings(schema, io, label);
  if (findings.length > 0) throw new SchemaNotPortableError(label, findings);
  return exportJsonSchema(schema, io);
}

/**
 * `z.toJSONSchema`, with each check that follows a rewrite (`.trim()`, `.toLowerCase()`) said over the text as sent.
 * Call it only on a schema `portabilityFindings` passed, or whose findings the record names.
 */
export function exportJsonSchema(schema: z.core.$ZodType, io: 'input' | 'output'): Record<string, unknown> {
  return z.toJSONSchema(schema, {
    io,
    unrepresentable: 'throw',
    override: (ctx) => {
      const said = rewrittenJson(ctx.zodSchema);
      if (said === undefined) return;
      for (const key of Object.keys(ctx.jsonSchema)) Reflect.deleteProperty(ctx.jsonSchema, key);
      Object.assign(ctx.jsonSchema, said);
    },
  });
}

type Check = NonNullable<z.core.$ZodTypeDef['checks']>[number];

/** A check's own setting by name, when it is a number; zod types a check's settings only on its own kind. */
function setting(check: Check, key: string): unknown {
  return Reflect.get(check._zod.def, key);
}

/** The construct of a check after a rewrite that no pattern can say; named in the record's `checks`, it is carried by name. */
export const REWRITTEN_CHECK = 'a check on the rewritten text (.trim, .toLowerCase) JSON Schema cannot say; name it in checks';

/** The string checks of `schema`, in order, or none when it is not a string. */
function stringChecks(schema: z.core.$ZodType): readonly Check[] {
  return schema._zod.def.type === 'string' ? (schema._zod.def.checks ?? []) : [];
}

/**
 * Which rewrite an overwrite check is, found by what it does: zod keeps only the function. zod's `.trim()` strips exactly
 * the whitespace and line ends JavaScript's `\s` names, and nothing else.
 */
function rewriteOf(check: Check): 'trim' | 'case' | 'other' | undefined {
  const tx: unknown = setting(check, 'tx');
  if (check._zod.def.check !== 'overwrite' || typeof tx !== 'function') return undefined;
  if (tx(' \t\n ﻿a B \r ') === 'a B') return 'trim';
  const out: unknown = tx('aB');
  return out === 'ab' || out === 'AB' ? 'case' : 'other';
}

/** True when `source` reads the same whether its text is upper or lower case: its only letters are paired ranges. */
function caseBlind(source: string): boolean {
  const bare = source
    .replace(/\\[pPuxck]/g, 'A')
    .replace(/\\./g, '')
    .replace(/A-Za-z|a-zA-Z|A-Fa-f|a-fA-F/g, '');
  return !/[A-Za-z]/.test(bare);
}

/**
 * A pattern zod checks on the trimmed text, as one that holds on the text as sent exactly when it holds on the trimmed
 * text, or undefined when none can. It must be unable to match whitespace anywhere (no `.`, negated class, blank, or
 * escape naming one); then any match lies inside the trimmed text, so `^\s*(?:inner)\s*$` (or the half anchored) says it.
 */
function overTrimmed(source: string): string | undefined {
  const head = source.startsWith('^');
  const tail = source.endsWith('$') && !source.endsWith('\\$');
  const inner = source.slice(head ? 1 : 0, tail ? -1 : undefined);
  let depth = 0;
  let inClass = false;
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i] ?? '';
    if (/\s/.test(c)) return undefined;
    if (c === '\\') {
      if (/[sWDpPuxtnrfv0c]/.test(inner[i + 1] ?? '')) return undefined;
      i++;
      continue;
    }
    if (inClass) {
      if (c === ']') inClass = false;
      continue;
    }
    if (c === '[') {
      if (inner[i + 1] === '^') return undefined;
      inClass = true;
    } else if (c === '.' || c === '^' || c === '$') return undefined;
    else if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (c === '|' && depth === 0 && (head || tail)) return undefined;
  }
  return `${head ? '^\\s*' : ''}(?:${inner})${tail ? '\\s*$' : ''}`;
}

/** A pattern over the text as sent that holds exactly when the trimmed text is `min` to `max` characters long. */
function trimmedLength(min: number, max: number): string {
  const ways: string[] = [];
  if (min === 0) ways.push('');
  if (min <= 1 && max >= 1) ways.push('\\S');
  if (max >= 2) ways.push(`\\S[\\s\\S]{${Math.max(min - 2, 0)},${Number.isFinite(max) ? max - 2 : ''}}\\S`);
  return `^\\s*(?:${ways.join('|')})\\s*$`;
}

/** The lengths a check allows, from below and above; open where it says nothing. */
interface Bounds {
  min: number;
  max: number;
}

const OPEN: Readonly<Bounds> = { min: 0, max: Number.POSITIVE_INFINITY };

/**
 * `schema`'s checks split at its first rewrite (`.trim()`, `.toLowerCase()`). Each check after it is said over the text
 * as sent: a length as sent (a case rewrite keeps the length zod and JSON Schema count) or of the trimmed text, a
 * pattern; a refinement is named elsewhere; one none can say is `unsaid`.
 */
interface Rewritten {
  readonly before: readonly Check[];
  readonly sent: Bounds;
  readonly trimmed: Bounds | undefined;
  readonly patterns: readonly string[];
  readonly unsaid: number;
}

/** A length check's bounds, or undefined for any other check. */
function boundsOf(check: Check): Bounds | undefined {
  const kind = check._zod.def.check;
  const of = (key: string): number => {
    const value = setting(check, key);
    if (typeof value !== 'number') throw new Error(`zod ${kind} has no ${key}`);
    return value;
  };
  if (kind === 'min_length') return { ...OPEN, min: of('minimum') };
  if (kind === 'max_length') return { ...OPEN, max: of('maximum') };
  if (kind === 'length_equals') return { min: of('length'), max: of('length') };
  return undefined;
}

/** The pattern a format or regex check holds the text to, when it has one with no flag JSON Schema lacks. */
function patternOf(check: Check): string | undefined {
  const pattern = setting(check, 'pattern');
  return check._zod.def.check === 'string_format' && pattern instanceof RegExp && pattern.flags.replace(/[gyu]/g, '') === ''
    ? pattern.source
    : undefined;
}

const narrow = (a: Bounds, b: Bounds): Bounds => ({ min: Math.max(a.min, b.min), max: Math.min(a.max, b.max) });

/** `schema`'s checks after its first rewrite, said over the text as sent; undefined when no check follows a rewrite. */
function rewritten(schema: z.core.$ZodType): Rewritten | undefined {
  const checks = stringChecks(schema);
  const first = checks.findIndex((c) => rewriteOf(c) !== undefined);
  if (first < 0 || first === checks.length - 1) return undefined;
  const seen = new Set<'trim' | 'case' | 'other'>();
  let sent: Bounds = { ...OPEN };
  let trimmed: Bounds | undefined;
  const patterns: string[] = [];
  let unsaid = 0;
  for (const check of checks.slice(first)) {
    const rewrite = rewriteOf(check);
    if (rewrite !== undefined) {
      seen.add(rewrite);
      continue;
    }
    if (check._zod.def.check === 'custom') continue;
    const bounds = boundsOf(check);
    const pattern = bounds === undefined ? patternOf(check) : undefined;
    const said =
      seen.has('other') ||
      (bounds === undefined && pattern === undefined) ||
      (pattern !== undefined && seen.has('case') && !caseBlind(pattern))
        ? undefined
        : bounds !== undefined
          ? bounds
          : seen.has('trim') && pattern !== undefined
            ? overTrimmed(pattern)
            : pattern;
    if (said === undefined) unsaid++;
    else if (typeof said === 'string') patterns.push(said);
    else if (seen.has('trim')) trimmed = narrow(trimmed ?? OPEN, said);
    else sent = narrow(sent, said);
  }
  return { before: checks.slice(0, first), sent, trimmed, patterns, unsaid };
}

/** What the export cannot say of `schema`'s checks after a rewrite: each is a refinement the record must name. */
function afterRewriteFindings(schema: z.core.$ZodType): string[] {
  return Array.from({ length: rewritten(schema)?.unsaid ?? 0 }, () => REWRITTEN_CHECK);
}

/**
 * The JSON Schema of a string whose checks follow a rewrite, each said over the text as sent; undefined when none does.
 * The checks before the rewrite are as zod writes them. A check none can say is left out: `portabilityFindings` has
 * made the record name it in `checks`.
 */
function rewrittenJson(schema: z.core.$ZodType): z.core.JSONSchema.BaseSchema | undefined {
  const split = rewritten(schema);
  if (split === undefined) return undefined;
  const {
    $schema: _dialect,
    pattern,
    allOf,
    ...json
  } = z.toJSONSchema(z.core.clone(schema, { ...schema._zod.def, checks: [...split.before] }), { unrepresentable: 'throw' });
  const sent = narrow(split.sent, { min: json.minLength ?? 0, max: json.maxLength ?? Number.POSITIVE_INFINITY });
  if (sent.min > 0) json.minLength = sent.min;
  if (sent.max !== Number.POSITIVE_INFINITY) json.maxLength = sent.max;
  const patterns = [
    ...(pattern === undefined ? [] : [pattern]),
    ...(allOf ?? []).flatMap((p) => (typeof p === 'object' && typeof p.pattern === 'string' ? [p.pattern] : [])),
    ...(split.trimmed === undefined ? [] : [trimmedLength(split.trimmed.min, split.trimmed.max)]),
    ...split.patterns,
  ];
  const [only, ...more] = patterns;
  if (only !== undefined && more.length === 0) json.pattern = only;
  else if (patterns.length > 1) json.allOf = patterns.map((p) => ({ pattern: p }));
  return json;
}
