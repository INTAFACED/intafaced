import { isModuleId, type ModuleId } from '@intafaced/config';
import { compileSafe, safeTest } from '@intafaced/safe-regex';

export const SUBJECT_PREFIX = 'intafaced';

const TOKEN_RE = compileSafe('^[a-z][a-z0-9_]*$');
const TOKEN_DESC = '^[a-z][a-z0-9_]*$';

export const VERBS = [
  'created',
  'updated',
  'deleted',
  'posted',
  'accepted',
  'rejected',
  'cancelled',
  'filled',
  'settled',
  'failed',
  'expired',
  'locked',
  'released',
  'refunded',
  'earned',
  'approved',
  'opened',
  'closed',
  'started',
  'completed',
  'liquidated',
  'disputed',
  'resolved',
  'requested',
  'submitted',
  'confirmed',
  'reversed',
  'frozen',
  'attested',
  'sent',
  'escalated',
  'triggered',
  'paused',
  'skipped',
  'stopped',
  'crossed',
] as const;

export type Verb = (typeof VERBS)[number];

export class InvalidSubjectError extends Error {
  constructor(subject: string, reason: string) {
    super(`Invalid NATS subject "${subject}": ${reason} (law: ${SUBJECT_PREFIX}.<service>.<entity>.<verb>, §10)`);
    this.name = 'InvalidSubjectError';
  }
}

export interface ParsedSubject {
  readonly service: ModuleId;
  readonly entity: string;
  readonly verb: Verb;
  readonly subject: string;
}

export function subject(service: ModuleId, entity: string, verb: Verb): string {
  const s = `${SUBJECT_PREFIX}.${service}.${entity}.${verb}`;
  assertValidSubject(s);
  return s;
}

export function assertValidSubject(s: string): asserts s is string {
  const parts = s.split('.');
  if (parts.length !== 4) throw new InvalidSubjectError(s, `expected 4 tokens, got ${parts.length}`);

  const [prefix, service, entity, verb] = parts as [string, string, string, string];

  if (prefix !== SUBJECT_PREFIX) throw new InvalidSubjectError(s, `prefix must be "${SUBJECT_PREFIX}"`);
  if (!isModuleId(service)) throw new InvalidSubjectError(s, `"${service}" is not a registered module`);
  const entityOk = safeTest(TOKEN_RE, entity, { maxInputLen: 128 });
  if (!entityOk.ok || !entityOk.matched) {
    throw new InvalidSubjectError(s, `entity "${entity}" must match ${TOKEN_DESC}`);
  }
  if (!(VERBS as readonly string[]).includes(verb)) {
    throw new InvalidSubjectError(s, `verb "${verb}" is not a declared past-tense verb`);
  }
}

export function parseSubject(s: string): ParsedSubject {
  assertValidSubject(s);
  const [, service, entity, verb] = s.split('.') as [string, ModuleId, string, Verb];
  return { service, entity, verb, subject: s };
}

export function wildcard(service: ModuleId, entity?: string): string {
  return entity ? `${SUBJECT_PREFIX}.${service}.${entity}.*` : `${SUBJECT_PREFIX}.${service}.>`;
}

export function streamName(service: ModuleId, prefix = 'INTAFACED'): string {
  return `${prefix}_${service.replace(/-/g, '_').toUpperCase()}`;
}
