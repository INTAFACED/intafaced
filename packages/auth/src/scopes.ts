export const SCOPES = [
  'identity:read',
  'identity:write',

  'ledger:read',

  'trade:read',
  'trade:write',
  'trade:withdraw',

  'copy:lead',
  'copy:follow',

  'pay:read',
  'pay:write',
  'pay:refund',
  'pay:payout',
  'pay:onboard',

  'p2p:read',
  'p2p:write',

  'token:read',
  'token:stake',

  'blueprint:read',
  'blueprint:write',

  'bank:read',
  'bank:write',
  'bank:card',

  'launch:read',
  'launch:write',
  'market:read',
  'market:write',
  'market:ops',
  'academy:read',
  'academy:write',

  'agents:read',
  'agents:execute',

  'notify:read',
  'notify:write',
  'support:read',
  'support:write',
  'support:ops',
  'support:lookup',

  'tax:read',
  'tax:write',

  'campaigns:read',
  'campaigns:write',
  'campaigns:ops',

  'ops:read',
  'ops:write',

  'protocol:read',

  'quant:read',
  'quant:run',

  'admin:read',
  'admin:write',
  'admin:treasury',
  'admin:compliance',
] as const;

export type Scope = (typeof SCOPES)[number];

const SCOPE_SET: ReadonlySet<string> = new Set(SCOPES);

export function isScope(value: string): value is Scope {
  return SCOPE_SET.has(value);
}

const IMPLIED: Partial<Record<Scope, readonly Scope[]>> = {
  'admin:treasury': ['admin:read'],
  'admin:compliance': ['admin:read'],
};

export function expandScopes(granted: readonly string[]): Set<Scope> {
  const out = new Set<Scope>();
  for (const s of granted) {
    if (!isScope(s)) continue;
    out.add(s);
    for (const implied of IMPLIED[s] ?? []) out.add(implied);
  }
  return out;
}

export function hasScope(granted: readonly string[], required: Scope): boolean {
  return expandScopes(granted).has(required);
}

export const INTERACTIVE_ONLY_SCOPES: readonly Scope[] = [
  'trade:withdraw',
  'admin:treasury',
  'bank:card',
  'pay:onboard',
  'admin:read',
  'admin:write',
  'admin:compliance',
  'support:ops',
  'support:lookup',
  'market:ops',
  'campaigns:ops',
];

export const PAY_STEP_UP_SCOPES = ['pay:refund', 'pay:payout'] as const;
export type PayStepUpScope = (typeof PAY_STEP_UP_SCOPES)[number];

export const PAY_STEP_UP_ACCESS_TTL_SECONDS = 600;

export const PAY_STEP_UP_FACTOR_TTL_SECONDS = 300;

export function isPayStepUpScope(scope: string): scope is PayStepUpScope {
  return (PAY_STEP_UP_SCOPES as readonly string[]).includes(scope);
}

export const SESSION_MFA_SCOPES: readonly Scope[] = ['trade:withdraw', 'admin:treasury', 'bank:card', 'pay:onboard'];

export const PERSON_ONLY_SCOPES: readonly Scope[] = ['agents:execute'];

export function isKeyForbiddenScope(scope: string): boolean {
  return (INTERACTIVE_ONLY_SCOPES as readonly string[]).includes(scope) || (PERSON_ONLY_SCOPES as readonly string[]).includes(scope);
}

export function assertKeyScopesAllowed(scopes: readonly string[]): void {
  const forbidden = scopes.filter(isKeyForbiddenScope);
  if (forbidden.length > 0) {
    throw new Error(`Scopes ${forbidden.join(', ')} cannot be granted to an API key — they require an interactive session (§9)`);
  }
}

const SESSION_SCOPE_LIST = [
  'identity:read',
  'identity:write',
  'ledger:read',
  'trade:read',
  'trade:write',
  'copy:lead',
  'copy:follow',
  'p2p:read',
  'p2p:write',
  'token:read',
  'token:stake',
  'academy:read',
  'academy:write',
  'agents:read',
  'agents:execute',
  'blueprint:read',
  'blueprint:write',
  'bank:read',
  'bank:write',
  'notify:read',
  'notify:write',
  'support:read',
  'support:write',
  'tax:read',
  'tax:write',
  'ops:read',
  'ops:write',
  'campaigns:read',
  'campaigns:write',
  'market:read',
  'market:write',
  'protocol:read',
  'quant:read',
  'quant:run',
] as const satisfies readonly Scope[];

export type SessionScope = (typeof SESSION_SCOPE_LIST)[number];

export const SESSION_SCOPES: readonly SessionScope[] = SESSION_SCOPE_LIST;

/**
 * Operator scopes a live founder session may receive, and only these.
 *
 * The lead publishes the subset in `IDENTITY_FOUNDER_SESSION_SCOPES`. Blank
 * grants nothing. `admin:treasury`, `trade:withdraw`, `bank:card` and every
 * `pay:` scope are absent on purpose: they move money or spend a card, and a
 * founder session must not grow them from this list. `academy:read`,
 * `agents:read`, `bank:read` and `token:read` are already in `SESSION_SCOPES`.
 *
 * Granted only to a live founder on an interactive MFA session that is not an
 * API key and not a sub-account. Re-read the config on every refresh.
 * `assertDelegatableScopes` refuses every name here, so a founder cannot copy
 * one onto a key.
 */
export const FOUNDER_SESSION_SCOPE_ALLOWLIST = [
  'admin:read',
  'admin:write',
  'admin:compliance',
  'market:ops',
  'support:ops',
  'support:lookup',
  'campaigns:ops',
] as const satisfies readonly Scope[];

export const FOUNDER_DESK_SCOPES = FOUNDER_SESSION_SCOPE_ALLOWLIST;

export const FOUNDER_SCOPE_INVALID = 'identity.founder_scope_invalid' as const;

export class FounderScopeInvalidError extends Error {
  readonly code = FOUNDER_SCOPE_INVALID;
  constructor(name: string) {
    super(`${FOUNDER_SCOPE_INVALID}: ${name || '(blank)'}`);
    this.name = 'FounderScopeInvalidError';
  }
}

export function parseFounderSessionScopes(raw: string | undefined | null): readonly Scope[] {
  if (raw === undefined || raw === null) return [];
  const text = raw.trim();
  if (text === '') return [];
  const out: Scope[] = [];
  for (const part of text.split(',')) {
    const name = part.trim();
    if (name === '' || !(FOUNDER_SESSION_SCOPE_ALLOWLIST as readonly string[]).includes(name) || out.includes(name as Scope)) {
      throw new FounderScopeInvalidError(name);
    }
    out.push(name as Scope);
  }
  return out;
}

export function founderSessionScopesFromEnv(raw: string | undefined | null): {
  readonly scopes: readonly Scope[];
  readonly configValue: string;
} {
  const configValue = (raw ?? '').trim();
  return { scopes: parseFounderSessionScopes(configValue), configValue };
}

export function scopesForFounderSession(
  base: readonly Scope[],
  opts: {
    readonly founder: boolean;
    readonly mfa: boolean;
    readonly apiKey?: boolean;
    readonly subAccount?: boolean;
    readonly configured?: readonly Scope[];
  },
): Scope[] {
  const out = [...base];
  if (!opts.founder || !opts.mfa || opts.apiKey === true || opts.subAccount === true) return out;
  for (const scope of opts.configured ?? []) {
    if (!(FOUNDER_SESSION_SCOPE_ALLOWLIST as readonly string[]).includes(scope)) continue;
    if (!out.includes(scope)) out.push(scope);
  }
  return out;
}

export const WITHHELD_FROM_SESSION: Readonly<Record<Exclude<Scope, SessionScope>, string>> = {
  'trade:withdraw': 'Issued only by auth.stepUp, against a second factor',

  'pay:read': 'Merchant acquiring surface — granted by merchant onboarding',
  'pay:write': 'Merchant acquiring surface — granted by merchant onboarding',
  'pay:refund': 'Merchant acquiring surface — refunds another party’s payment; issued only by auth.stepUpPay',
  'pay:payout': 'Merchant acquiring surface — issued only by auth.stepUpPay step-up, for at most ten minutes',
  'pay:onboard': 'Opens one root merchant account. Interactive only, so it can never sit on an API key. Not issued on an ordinary session.',

  'bank:card': 'Card spend authority — interactive-only step-up surface (§9, §18)',

  'launch:read': 'No launch:* router: svc-launch is registered, not built; the /launch room uses token:* and agents:*',
  'launch:write': 'No launch:* router: svc-launch is registered, not built; the /launch room uses token:* and agents:*',

  'support:ops': 'Operator scope — support desk staff actions',
  'support:lookup': 'Operator scope — support desk read of one customer’s records, staff-only',

  'market:ops': 'Operator scope — vetting a vendor application is a human decision',

  'campaigns:ops': 'Operator scope — running a campaign is a staff action',

  'admin:read': 'Operator scope',
  'admin:write': 'Operator scope',
  'admin:treasury': 'Operator scope, and interactive-only (§9)',
  'admin:compliance': 'Operator scope — approving your own KYC is self-verification',
};

export function assertDelegatableScopes(
  requested: readonly string[],
  grantorScopes: readonly string[],
  options?: { readonly payStepUp?: boolean },
): void {
  const unknown = requested.filter((s) => !isScope(s));
  if (unknown.length > 0) {
    throw new Error(`Unknown scopes: ${unknown.join(', ')}`);
  }

  assertKeyScopesAllowed(requested);

  const stepUp = requested.filter((s) => isPayStepUpScope(s));
  if (stepUp.length > 0 && options?.payStepUp !== true) {
    throw new Error(`Scopes ${stepUp.join(', ')} can be granted to an API key only when explicitly requested under step-up`);
  }

  const held = expandScopes(grantorScopes);
  const notHeld = requested.filter((s) => !held.has(s as Scope));
  if (notHeld.length > 0) {
    throw new Error(`Cannot grant scopes the granting session does not hold: ${notHeld.join(', ')}`);
  }
  const desk = requested.filter((s) => (FOUNDER_DESK_SCOPES as readonly string[]).includes(s));
  if (desk.length > 0) {
    throw new Error(`Founder desk scopes stay on the interactive founder session: ${desk.join(', ')}`);
  }
}
