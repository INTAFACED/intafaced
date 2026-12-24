import { z } from 'zod';
import { testNetworksAllowed } from './app-env.js';

type Env = Record<string, unknown>;

/**
 * What the beta doesn't ask, because it holds TEST money only.
 * Every shortcut carries this prefix, and any variable with it stops a start outside the local test stack and the beta
 * posture: a new shortcut is guarded by its name, and by nothing that somebody has to remember.
 */
export const BETA_SHORTCUT_PREFIX = 'INTAFACED_BETA_SHORTCUT_';

/** Whole days a browser stays signed in, keeps its wallet connected and keeps its trading key. */
export const BETA_REMEMBER_DAYS_ENV = `${BETA_SHORTCUT_PREFIX}REMEMBER_DAYS` as const;
/** `trusted`: a sign-in from a new browser needs no mailed code. */
export const BETA_NEW_DEVICE_ENV = `${BETA_SHORTCUT_PREFIX}NEW_DEVICE` as const;
/** `full`: every account may do what a fully verified one may. What is on record about a person stays as it is. */
export const BETA_LEVEL_ENV = `${BETA_SHORTCUT_PREFIX}LEVEL` as const;
/** `skip`: a signed-in person isn't asked a second time who they are. The Rust services read it in `crates/service-kit/src/env.rs`. */
export const BETA_CONFIRM_ENV = `${BETA_SHORTCUT_PREFIX}CONFIRM` as const;
/** The key of the front behind the outer login. A ticket signed with it says who passed that login, and is the sign-in. */
export const BETA_OUTER_LOGIN_KEY_ENV = `${BETA_SHORTCUT_PREFIX}OUTER_LOGIN_KEY` as const;
/** The TEST person whose answers stand for the sign-up questions the beta doesn't ask, as JSON. */
export const BETA_TEST_PERSON_ENV = `${BETA_SHORTCUT_PREFIX}TEST_PERSON` as const;
/** `no-passkey`: the stack's TEST wallet provider makes a wallet and signs for its owner without a passkey. */
export const BETA_TEST_WALLET_ENV = `${BETA_SHORTCUT_PREFIX}TEST_WALLET` as const;

/** What JWT_REFRESH_TTL_SECONDS takes at most. External: the venue takes a trading key of at most 180 days. */
export const BETA_REMEMBER_DAYS_MAX = 90;

export const BETA_SHORTCUT_REFUSE_CODE = 'config.beta_shortcut_refused' as const;

const MIN_KEY_LENGTH = 32;

const KNOWN: ReadonlySet<string> = new Set([
  BETA_REMEMBER_DAYS_ENV,
  BETA_NEW_DEVICE_ENV,
  BETA_OUTER_LOGIN_KEY_ENV,
  BETA_TEST_PERSON_ENV,
  BETA_TEST_WALLET_ENV,
  BETA_LEVEL_ENV,
  BETA_CONFIRM_ENV,
]);

const testPersonSchema = z
  .object({
    label: z.literal('TEST'),
    legalName: z.string().startsWith('TEST '),
    country: z.string().regex(/^[A-Z]{2}$/),
    dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  })
  .strict();
export type BetaTestPerson = z.infer<typeof testPersonSchema>;

export class BetaShortcutError extends Error {
  readonly code = BETA_SHORTCUT_REFUSE_CODE;
  constructor(readonly issues: readonly string[]) {
    super(
      `BETA SHORTCUT REFUSED (${BETA_SHORTCUT_REFUSE_CODE}). Refusing to start.\n` +
        `A setting that starts with ${BETA_SHORTCUT_PREFIX} leaves out a step that real customers take. It works only on the local test stack ` +
        `and on the beta with test money, never in production.\n  - ${issues.join('\n  - ')}`,
    );
    this.name = 'BetaShortcutError';
  }
}

const isSet = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';

function rememberDays(env: Env): number | null {
  const raw = env[BETA_REMEMBER_DAYS_ENV];
  if (!isSet(raw) || !/^[1-9]\d{0,2}$/.test(raw.trim())) return null;
  const days = Number(raw.trim());
  return days <= BETA_REMEMBER_DAYS_MAX ? days : null;
}

function testPerson(env: Env): BetaTestPerson | null {
  const raw = env[BETA_TEST_PERSON_ENV];
  if (!isSet(raw)) return null;
  try {
    return testPersonSchema.safeParse(JSON.parse(raw)).data ?? null;
  } catch {
    return null;
  }
}

export function betaShortcutIssues(env: Env = process.env): string[] {
  const set = Object.keys(env)
    .filter((key) => key.toUpperCase().startsWith(BETA_SHORTCUT_PREFIX) && isSet(env[key]))
    .sort();
  if (set.length === 0) return [];
  const text = Object.fromEntries(Object.entries(env).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
  if (!testNetworksAllowed(text)) return set.map((key) => `${key} is set`);
  const issues = set.filter((key) => !KNOWN.has(key)).map((key) => `${key} is not a shortcut this build knows`);
  if (isSet(env[BETA_REMEMBER_DAYS_ENV]) && rememberDays(env) === null)
    issues.push(`${BETA_REMEMBER_DAYS_ENV} must be whole days from 1 to ${BETA_REMEMBER_DAYS_MAX}`);
  for (const [key, word] of [
    [BETA_NEW_DEVICE_ENV, 'trusted'],
    [BETA_LEVEL_ENV, 'full'],
    [BETA_CONFIRM_ENV, 'skip'],
    [BETA_TEST_WALLET_ENV, 'no-passkey'],
  ] as const)
    if (isSet(env[key]) && env[key] !== word) issues.push(`${key} must be exactly ${word}`);
  const key = env[BETA_OUTER_LOGIN_KEY_ENV];
  if (isSet(key) && key.trim().length < MIN_KEY_LENGTH)
    issues.push(`${BETA_OUTER_LOGIN_KEY_ENV} must be at least ${MIN_KEY_LENGTH} characters`);
  if (isSet(env[BETA_TEST_PERSON_ENV]) && testPerson(env) === null)
    issues.push(`${BETA_TEST_PERSON_ENV} must be a person labelled TEST with a legalName, a country and a dateOfBirth`);
  if (isSet(key) !== isSet(env[BETA_TEST_PERSON_ENV])) issues.push(`${BETA_OUTER_LOGIN_KEY_ENV} and ${BETA_TEST_PERSON_ENV} go together`);
  return issues;
}

export function assertBetaShortcuts(env: Env = process.env): void {
  const issues = betaShortcutIssues(env);
  if (issues.length > 0) throw new BetaShortcutError(issues);
}

export interface BetaShortcuts {
  /** Seconds a browser is remembered, or null where the ordinary limits hold. */
  readonly rememberSeconds: number | null;
  readonly trustNewDevice: boolean;
  /** The level every account is let in at, or null where it needs its own. */
  readonly openLevel: 'full' | null;
  readonly skipConfirm: boolean;
  /** Who passed the outer login is signed in by it, and a new account takes the TEST person's answers. */
  readonly outerLogin: { readonly key: string; readonly person: BetaTestPerson } | null;
  readonly testWalletWithoutPasskey: boolean;
}

/** The only reader of the shortcuts. It throws where they may not be set, so no caller can use one there. */
export function betaShortcuts(env: Env = process.env): BetaShortcuts {
  assertBetaShortcuts(env);
  const days = rememberDays(env);
  const key = env[BETA_OUTER_LOGIN_KEY_ENV];
  const person = testPerson(env);
  return {
    rememberSeconds: days === null ? null : days * 86_400,
    trustNewDevice: env[BETA_NEW_DEVICE_ENV] === 'trusted',
    outerLogin: isSet(key) && person ? { key: key.trim(), person } : null,
    openLevel: env[BETA_LEVEL_ENV] === 'full' ? 'full' : null,
    skipConfirm: env[BETA_CONFIRM_ENV] === 'skip',
    testWalletWithoutPasskey: env[BETA_TEST_WALLET_ENV] === 'no-passkey',
  };
}
