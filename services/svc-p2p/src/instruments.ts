import { createHash } from 'node:crypto';
import { LinearPattern, PatternError } from './linear-pattern.js';
import { P2P_COPY, resolveP2pCopy } from './user-copy.js';

export interface FieldSpec {
  readonly key: string;
  readonly label: string;
  readonly required: boolean;
  readonly pattern?: string;
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly sensitive?: boolean;
  readonly help?: string;
  readonly holderName?: boolean;
}

export interface MethodSchema {
  readonly methodId: string;
  readonly country: string;
  readonly label: string;
  readonly fields: readonly FieldSpec[];
  readonly enabled: boolean;
  readonly settlement: MethodSettlement;
  readonly kind: MethodKind;
  readonly noteRules: MethodNoteRules | null;
  readonly cashRules: MethodCashRules | null;
}

export type MethodKind = 'transfer' | 'cash_in_person';

export interface MethodNoteRules {
  readonly guidance: string;
  readonly forbidden: readonly string[];
}

export interface MethodCashRules {
  readonly meetingGuidance: string;
  readonly proof: string;
  readonly releaseWindowSeconds: number;
}

export type MethodSettlement = { readonly instant: true } | { readonly instant: false; readonly windowSeconds: number | null };

export const ANY_COUNTRY = '*';

export const MAX_PATTERN_LENGTH = 200;
export const MAX_VALUE_LENGTH = 512;
const MAX_FIELDS = 24;
const MAX_LABEL_LENGTH = 120;

export type InstrumentErrorCode =
  | 'p2p.instrument_schema_invalid'
  | 'p2p.instrument_method_unknown'
  | 'p2p.instrument_method_disabled'
  | 'p2p.instrument_field_missing'
  | 'p2p.instrument_field_undeclared'
  | 'p2p.instrument_field_invalid'
  | 'p2p.instrument_country_invalid'
  | 'p2p.instrument_not_found'
  | 'p2p.instrument_slot_taken'
  | 'p2p.instrument_id_required'
  | 'p2p.take_refused'
  | 'p2p.instrument_retention_unset'
  | 'p2p.instrument_list_limit_unset'
  | 'p2p.method_schema_list_limit_unset'
  | 'p2p.access_log_limit_unset'
  | 'p2p.purge_snapshots_limit_unset'
  | 'p2p.delist_reason_required'
  | 'p2p.account_format_invalid'
  | 'p2p.holder_name_mismatch'
  | 'p2p.holder_name_unverified'
  | 'p2p.holder_name_unverifiable';

const FIELD_REFUSALS: ReadonlySet<InstrumentErrorCode> = new Set([
  'p2p.account_format_invalid',
  'p2p.instrument_field_missing',
  'p2p.instrument_field_invalid',
]);

export class InstrumentError extends Error {
  readonly limit?: { readonly until: null; readonly field: string };
  constructor(
    message: string,
    readonly code: InstrumentErrorCode,
    readonly field?: string,
  ) {
    super(message);
    this.name = 'InstrumentError';
    if (field !== undefined && FIELD_REFUSALS.has(code)) this.limit = { until: null, field };
  }
}

export const TAKE_REFUSED_MESSAGE = resolveP2pCopy(P2P_COPY.takeRefused);

export function takeRefused(): InstrumentError {
  return new InstrumentError(TAKE_REFUSED_MESSAGE, 'p2p.take_refused');
}

export function methodIdFromOfferEntry(entry: unknown): string | null {
  if (typeof entry === 'string') {
    const id = methodIdKey(entry);
    return id.length > 0 ? id : null;
  }
  if (entry && typeof entry === 'object' && 'id' in entry) {
    const id = (entry as { id: unknown }).id;
    if (typeof id === 'string') {
      const key = methodIdKey(id);
      return key.length > 0 ? key : null;
    }
  }
  return null;
}

export function methodsWithLiveDestination<T>(declared: readonly T[], liveMethodKeys: ReadonlySet<string>): T[] {
  const out: T[] = [];
  for (const entry of declared) {
    const id = methodIdFromOfferEntry(entry);
    if (id !== null && liveMethodKeys.has(id)) out.push(entry);
  }
  return out;
}

export function missingSellDestinations(declared: readonly unknown[], liveMethodKeys: ReadonlySet<string>): string[] {
  const missing: string[] = [];
  const seen = new Set<string>();
  for (const entry of declared) {
    const id = methodIdFromOfferEntry(entry);
    if (id === null) continue;
    if (liveMethodKeys.has(id) || seen.has(id)) continue;
    seen.add(id);
    missing.push(id);
  }
  return missing;
}

export function sellOfferBoardable(declared: readonly unknown[], liveMethodKeys: ReadonlySet<string>): boolean {
  return methodsWithLiveDestination(declared, liveMethodKeys).length > 0;
}

const KEY_RE = /^[a-z][a-z0-9_]{0,39}$/;
const METHOD_ID_RE = /^[a-z][a-z0-9_-]{0,63}$/;
const COUNTRY_RE = /^[A-Z]{2}$/;

export function normaliseCountry(raw: string): string {
  const value = raw.trim().toUpperCase();
  if (value === ANY_COUNTRY) return ANY_COUNTRY;
  if (!COUNTRY_RE.test(value)) {
    throw new InstrumentError(`"${raw}" is not an ISO 3166-1 alpha-2 country code`, 'p2p.instrument_country_invalid');
  }
  return value;
}

export function normaliseMethodId(raw: string): string {
  const value = methodIdKey(raw);
  if (!METHOD_ID_RE.test(value)) {
    throw new InstrumentError(
      `"${raw}" is not a usable method id — lowercase letters, digits, "_" and "-", starting with a letter`,
      'p2p.instrument_schema_invalid',
    );
  }
  return value;
}

export function methodIdKey(raw: string): string {
  return raw.trim().toLowerCase();
}

/**
 * External: The characters JS `trim()` strips, as the body of a regex bracket class, so a
 * comparison made in SQL trims exactly what `methodIdKey` trims (Postgres
 * `btrim` strips only spaces). Written as the characters themselves, so the
 * same class reads the same in JS and in a Postgres regex.
 */
export const METHOD_ID_PAD_CLASS = '\t-\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff';

export const METHOD_ID_PAD_SQL = `^[${METHOD_ID_PAD_CLASS}]+|[${METHOD_ID_PAD_CLASS}]+$`;

const HOLDER_NAME_MAX = 200;

export function parseFieldSpecs(raw: unknown): FieldSpec[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new InstrumentError('A method schema needs at least one field', 'p2p.instrument_schema_invalid');
  }
  if (raw.length > MAX_FIELDS) {
    throw new InstrumentError(`A method schema may declare at most ${MAX_FIELDS} fields`, 'p2p.instrument_schema_invalid');
  }

  const seen = new Set<string>();
  const specs: FieldSpec[] = [];

  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') {
      throw new InstrumentError('Each field must be an object', 'p2p.instrument_schema_invalid');
    }
    const f = entry as Record<string, unknown>;

    const key = typeof f.key === 'string' ? f.key.trim().toLowerCase() : '';
    if (!KEY_RE.test(key)) {
      throw new InstrumentError(`"${String(f.key)}" is not a usable field key`, 'p2p.instrument_schema_invalid');
    }
    if (seen.has(key)) {
      throw new InstrumentError(`Field "${key}" is declared twice`, 'p2p.instrument_schema_invalid', key);
    }
    seen.add(key);

    const label = typeof f.label === 'string' ? f.label.trim() : '';
    if (label.length === 0 || label.length > MAX_LABEL_LENGTH) {
      throw new InstrumentError(`Field "${key}" needs a label of 1–${MAX_LABEL_LENGTH} characters`, 'p2p.instrument_schema_invalid', key);
    }

    const spec: {
      key: string;
      label: string;
      required: boolean;
      pattern?: string;
      minLength?: number;
      maxLength?: number;
      sensitive?: boolean;
      help?: string;
      holderName?: boolean;
    } = { key, label, required: f.required !== false };

    if (f.pattern !== undefined) {
      if (typeof f.pattern !== 'string' || f.pattern.length === 0 || f.pattern.length > MAX_PATTERN_LENGTH) {
        throw new InstrumentError(
          `Field "${key}" has a pattern that is empty or longer than ${MAX_PATTERN_LENGTH}`,
          'p2p.instrument_schema_invalid',
          key,
        );
      }
      compilePattern(f.pattern, key);
      spec.pattern = f.pattern;
    }

    const bounds = readBounds(f, key);
    if (bounds.minLength !== undefined) spec.minLength = bounds.minLength;
    if (bounds.maxLength !== undefined) spec.maxLength = bounds.maxLength;

    if (f.sensitive !== undefined) spec.sensitive = f.sensitive === true;
    if (typeof f.help === 'string' && f.help.trim().length > 0) spec.help = f.help.trim().slice(0, 400);
    if (f.holderName !== undefined && f.holderName !== false) {
      if (f.holderName !== true) {
        throw new InstrumentError(`Field "${key}" has a holderName that is not true or false`, 'p2p.instrument_schema_invalid', key);
      }
      if (!spec.required) {
        throw new InstrumentError(`Field "${key}" names the account holder, so it must be required`, 'p2p.instrument_schema_invalid', key);
      }
      if (spec.maxLength === undefined || spec.maxLength > HOLDER_NAME_MAX) {
        throw new InstrumentError(
          `Field "${key}" names the account holder, so its maxLength must be set and at most ${HOLDER_NAME_MAX}`,
          'p2p.instrument_schema_invalid',
          key,
        );
      }
      spec.holderName = true;
    }

    specs.push(spec);
  }

  if (specs.filter((spec) => spec.holderName).length > 1) {
    throw new InstrumentError('A method schema names at most one account-holder field', 'p2p.instrument_schema_invalid');
  }
  return specs;
}

function readBounds(f: Record<string, unknown>, key: string): { minLength?: number; maxLength?: number } {
  const out: { minLength?: number; maxLength?: number } = {};

  for (const name of ['minLength', 'maxLength'] as const) {
    const value = f[name];
    if (value === undefined) continue;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > MAX_VALUE_LENGTH) {
      throw new InstrumentError(`Field "${key}" has a ${name} outside 1–${MAX_VALUE_LENGTH}`, 'p2p.instrument_schema_invalid', key);
    }
    out[name] = value;
  }

  if (out.minLength !== undefined && out.maxLength !== undefined && out.minLength > out.maxLength) {
    throw new InstrumentError(`Field "${key}" has minLength above maxLength`, 'p2p.instrument_schema_invalid', key);
  }
  return out;
}

export type InstrumentDetails = Readonly<Record<string, string>>;

export function validateDetails(schema: MethodSchema, raw: unknown): InstrumentDetails {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new InstrumentError('Instrument details must be an object of field values', 'p2p.instrument_field_invalid');
  }

  const declared = new Map(schema.fields.map((f) => [f.key, f]));
  const input = raw as Record<string, unknown>;

  for (const key of Object.keys(input)) {
    if (!declared.has(key)) {
      throw new InstrumentError(
        `"${schema.methodId}" in ${schema.country} declares no field "${key}"`,
        'p2p.instrument_field_undeclared',
        key,
      );
    }
  }

  const out: Record<string, string> = {};

  for (const field of schema.fields) {
    const value = input[field.key];

    if (value === undefined || value === null || value === '') {
      if (field.required) {
        throw new InstrumentError(`"${field.label}" is required`, 'p2p.instrument_field_missing', field.key);
      }
      continue;
    }

    if (typeof value !== 'string') {
      throw new InstrumentError(`"${field.label}" must be text`, 'p2p.instrument_field_invalid', field.key);
    }

    const trimmed = value.trim();
    if (trimmed.length === 0) {
      if (field.required) throw new InstrumentError(`"${field.label}" is required`, 'p2p.instrument_field_missing', field.key);
      continue;
    }
    if (trimmed.length > MAX_VALUE_LENGTH) {
      throw new InstrumentError(
        `"${field.label}" is longer than ${MAX_VALUE_LENGTH} characters`,
        'p2p.instrument_field_invalid',
        field.key,
      );
    }
    if (field.minLength !== undefined && trimmed.length < field.minLength) {
      throw new InstrumentError(
        `"${field.label}" is shorter than ${field.minLength} characters`,
        'p2p.instrument_field_invalid',
        field.key,
      );
    }
    if (field.maxLength !== undefined && trimmed.length > field.maxLength) {
      throw new InstrumentError(`"${field.label}" is longer than ${field.maxLength} characters`, 'p2p.instrument_field_invalid', field.key);
    }
    if (field.pattern !== undefined && !compilePattern(field.pattern, field.key).test(trimmed)) {
      const hint = field.help === undefined ? '' : `: ${field.help}`;
      throw new InstrumentError(`"${field.label}" is not in the expected format${hint}`, 'p2p.account_format_invalid', field.key);
    }

    out[field.key] = trimmed;
  }

  return Object.freeze(out);
}

const PATTERN_CACHE = new Map<string, LinearPattern>();
const PATTERN_CACHE_LIMIT = 256;

function compilePattern(source: string, key: string): LinearPattern {
  const cached = PATTERN_CACHE.get(source);
  if (cached !== undefined) return cached;

  let compiled: LinearPattern;
  try {
    compiled = LinearPattern.compile(source);
  } catch (err) {
    if (err instanceof PatternError) {
      throw new InstrumentError(
        err.problem === 'unsupported'
          ? `Field "${key}" has a pattern this validator cannot run: ${err.message}`
          : `Field "${key}" has a pattern that is not a valid regular expression: ${err.message}`,
        'p2p.instrument_schema_invalid',
        key,
      );
    }
    throw err;
  }

  if (PATTERN_CACHE.size >= PATTERN_CACHE_LIMIT) PATTERN_CACHE.clear();
  PATTERN_CACHE.set(source, compiled);
  return compiled;
}

export function fingerprintDetails(methodId: string, country: string, details: InstrumentDetails): string {
  const canonical = JSON.stringify(
    Object.keys(details)
      .sort()
      .map((k) => [k, details[k]]),
  );
  return createHash('sha256').update(`${methodId} ${country} ${canonical}`).digest('hex');
}

export function pickSchema(schemas: readonly MethodSchema[], methodId: string, country: string): MethodSchema | null {
  const forMethod = schemas.filter((s) => s.methodId === methodId);
  return forMethod.find((s) => s.country === country) ?? forMethod.find((s) => s.country === ANY_COUNTRY) ?? null;
}
