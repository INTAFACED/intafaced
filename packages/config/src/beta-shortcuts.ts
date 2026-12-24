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

/** What JWT_REFRESH_TTL_SECONDS takes at most. External: the venue takes a trading key of at most 180 days. */
export const BETA_REMEMBER_DAYS_MAX = 90;

export const BETA_SHORTCUT_REFUSE_CODE = 'config.beta_shortcut_refused' as const;

const KNOWN: ReadonlySet<string> = new Set([BETA_REMEMBER_DAYS_ENV, BETA_NEW_DEVICE_ENV, BETA_LEVEL_ENV, BETA_CONFIRM_ENV]);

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
  ] as const)
    if (isSet(env[key]) && env[key] !== word) issues.push(`${key} must be exactly ${word}`);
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
}

/** The only reader of the shortcuts. It throws where they may not be set, so no caller can use one there. */
export function betaShortcuts(env: Env = process.env): BetaShortcuts {
  assertBetaShortcuts(env);
  const days = rememberDays(env);
  return {
    rememberSeconds: days === null ? null : days * 86_400,
    trustNewDevice: env[BETA_NEW_DEVICE_ENV] === 'trusted',
    openLevel: env[BETA_LEVEL_ENV] === 'full' ? 'full' : null,
    skipConfirm: env[BETA_CONFIRM_ENV] === 'skip',
  };
}
