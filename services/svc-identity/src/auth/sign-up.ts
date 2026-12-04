import { createHmac, randomBytes } from 'node:crypto';
import { checkAccess, checkCitizenship, hasSubdivisionRows, isSubdivisionCode, regionCodeChain } from '@intafaced/config';
import { transaction, type Queryable } from '@intafaced/db';
import type { Sql } from 'postgres';
import { flowSubjectHash } from './password-reset.js';
import { sealBirthDate } from '../kyc/birth-date.js';
import { assertPasswordNotBreached, assertPasswordNotIdentity, assertPasswordShape, hashPassword, WeakPasswordError } from './passwords.js';
import { ACCOUNT_TYPES } from '@intafaced/contracts/identity-call-schemas';

export type AccountType = (typeof ACCOUNT_TYPES)[number];

/** The oldest age an owner could publish; anything above is not a published rule. */
const MAX_MIN_AGE = 25;
/** Region codes that name no country (EU, UN, the pseudo and unknown regions). */
const NOT_COUNTRIES = new Set(['EU', 'EZ', 'UN', 'QO', 'XA', 'XB', 'ZZ']);
const REGION_NAMES = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'code' });

export type SignUpErrorCode =
  | 'identity.signup_unwired'
  | 'identity.age_rule_unset'
  | 'identity.date_of_birth_invalid'
  | 'identity.underage'
  | 'identity.country_invalid'
  | 'identity.region_blocked'
  | 'identity.subdivision_required'
  | 'identity.us_person_unanswered'
  | 'identity.us_person_blocked'
  | 'identity.screening_unset'
  | 'identity.signup_expired'
  | 'identity.signup_code_used'
  | 'auth.password_policy'
  | 'auth.password_breached'
  | 'auth.handle_taken'
  | 'auth.email_taken';

export class SignUpError extends Error {
  constructor(
    message: string,
    readonly code: SignUpErrorCode,
  ) {
    super(message);
    this.name = 'SignUpError';
  }
}

export interface SignUpPolicy {
  readonly minAgeYears?: number | undefined;
  /** The owner's per-country off switch for sign-up. Blank closes none: sign-up is open where screening allows. */
  readonly closedCountries?: readonly string[] | undefined;
  /** The KYC document key: the date of birth is kept sealed under it. Null keeps none. */
  readonly birthDateKey?: Buffer | null | undefined;
}

export interface SignUpDeps extends SignUpPolicy {
  readonly sql: Sql;
  /** HMAC key for the address identifier and the ticket hash. Same key as the mailed codes. */
  readonly subjectKey: string | undefined;
  readonly now: () => Date;
  readonly log: { warn(obj: Record<string, unknown>, msg: string): void };
}

/** A proved new address: what `finishSignUp` needs back. Only the browser that entered the code holds the ticket. */
export interface SignUpTicket {
  readonly flowId: string;
  readonly ticket: string;
}

export interface SignUpDetails {
  readonly email: string;
  /** Left out, one is made; the person can change it in Account. */
  readonly handle?: string | undefined;
  readonly password: string;
  /** ISO 3166-1 alpha-2 country of residence. */
  readonly country: string;
  /**
   * ISO 3166-2 subdivision of residence (`CA-QC`), inside `country`. Required only where a subdivision of that country
   * is blocked on its own (`hasSubdivisionRows`), because the country alone cannot then say whether the person is served.
   */
  readonly subdivision?: string | undefined;
  /** Country of citizenship (ISO 3166-1 alpha-2), or an ISO 3166-2 subdivision. Screened against the sanctions list only. */
  readonly nationality?: string | undefined;
  /**
   * The person's own answer: a US citizen, green-card holder or US resident, wherever they live. Required: an unanswered
   * question is refused (`identity.us_person_unanswered`), never taken as no. Not kept; only read at the door.
   */
  readonly usPerson?: boolean | undefined;
  /** `YYYY-MM-DD`. Checked against the owner's minimum age; kept only sealed (`birthDateKey`). */
  readonly dateOfBirth: string;
  readonly accountType: AccountType;
}

/** The account a sign-up makes. The password hash never leaves the service. */
export interface SignUpAccount {
  readonly handle: string;
  readonly email: string;
  readonly passwordHash: string;
  readonly country: string;
}

function intIn(value: number | undefined, min: number, max: number): number | undefined {
  if (value === undefined || !Number.isInteger(value) || value < min || value > max) return undefined;
  return value;
}

/** A real ISO 3166-1 alpha-2 country, upper-cased, or undefined. */
export function countryCode(value: string): string | undefined {
  const code = value.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code) || NOT_COUNTRIES.has(code)) return undefined;
  return REGION_NAMES.of(code) === code ? undefined : code;
}

/** An ISO 3166-2 subdivision code inside a real country (`CA-ON`), upper-cased, or undefined. Shape only: no subdivision list ships. */
export function subdivisionCode(value: string): string | undefined {
  const code = value.trim().toUpperCase();
  return isSubdivisionCode(code) && countryCode(regionCodeChain(code)[1]!) ? code : undefined;
}

/** Whole years between a `YYYY-MM-DD` birth date and `now` (UTC), or undefined for a date that is not real or is in the future. */
export function ageOn(dateOfBirth: string, now: Date): number | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateOfBirth.trim());
  if (!match) return undefined;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const born = new Date(Date.UTC(y, m - 1, d));
  if (born.getUTCFullYear() !== y || born.getUTCMonth() !== m - 1 || born.getUTCDate() !== d) return undefined;
  if (born.getTime() > now.getTime() || y < 1900) return undefined;
  let age = now.getUTCFullYear() - y;
  if (now.getUTCMonth() < m - 1 || (now.getUTCMonth() === m - 1 && now.getUTCDate() < d)) age -= 1;
  return age;
}

/** What the sign-up flow keeps of its ticket. */
export function signUpTicketHash(subjectKey: string, ticket: string): string {
  return createHmac('sha256', subjectKey).update(`signup-ticket:${ticket}`).digest('hex');
}

/**
 * True while the owner's blocked-countries list is not set (no list, or a placeholder read under fail-closed): the same
 * answer sign-up's country check gets (`identity.screening_unset`), so sign-in refuses exactly when sign-up does
 * (J-identity-22 #1). The screening refusal comes before any region rule in `checkAccess`, so the region asked is moot.
 */
export function countryListUnset(): boolean {
  const { code } = checkAccess({ module: 'identity', region: 'DE', plane: 'fiat', kycTier: 'none' });
  return code === 'denied.screening_unconfigured' || code === 'denied.screening_fixture';
}

/** Age, then country and nationality. Throws the first refusal; nothing has been written yet. Exported for its unit test. */
export function assertEligible(deps: Pick<SignUpDeps, 'minAgeYears' | 'closedCountries'>, input: SignUpDetails, now: Date): string {
  const minAge = intIn(deps.minAgeYears, 1, MAX_MIN_AGE);
  if (minAge === undefined)
    throw new SignUpError('Sign-up is not available yet. The minimum age is not published.', 'identity.age_rule_unset');
  const age = ageOn(input.dateOfBirth, now);
  if (age === undefined) throw new SignUpError('Enter a real date of birth.', 'identity.date_of_birth_invalid');
  if (age < minAge) throw new SignUpError(`You must be at least ${minAge} to open an account.`, 'identity.underage');

  const country = countryCode(input.country);
  if (!country) throw new SignUpError('Choose the country you live in from the list.', 'identity.country_invalid');
  const subdivision = input.subdivision === undefined || input.subdivision === '' ? undefined : subdivisionCode(input.subdivision);
  if (input.subdivision && (!subdivision || !subdivision.startsWith(`${country}-`))) {
    throw new SignUpError('Choose the state or province you live in from the list.', 'identity.country_invalid');
  }
  const nationalityRaw = input.nationality === undefined || input.nationality === '' ? undefined : input.nationality;
  const nationality = nationalityRaw === undefined ? undefined : (countryCode(nationalityRaw) ?? subdivisionCode(nationalityRaw));
  if (nationalityRaw && !nationality) throw new SignUpError('Choose your nationality from the list.', 'identity.country_invalid');

  const paused = (code: string): boolean => code === 'denied.screening_unconfigured' || code === 'denied.screening_fixture';
  const pausedError = () => new SignUpError('Sign-up is paused: the blocked-countries list is not set.', 'identity.screening_unset');
  const blocked = () => new SignUpError('We cannot open accounts for this country right now.', 'identity.region_blocked');
  const closedSet = new Set((deps.closedCountries ?? []).map((c) => c.trim().toUpperCase()));
  // The owner's sign-up off switch names countries; it covers every subdivision in them.
  const closed = (region: string): boolean => regionCodeChain(region).some((c) => closedSet.has(c));
  const access = (region: string) => checkAccess({ module: 'identity', region, plane: 'fiat', kycTier: 'none' });

  // Where the person lives: both authorities, on the per-country switch (Hyperliquid terms 1.6 (a) and (b)). The
  // country first, so a paused screening list or a whole-country block answers before anyone is asked for a province.
  // A country with a subdivision blocked on its own (Ontario in Canada) then needs the subdivision, or the bare
  // country would let an Ontario resident through.
  // A region either authority blocks is refused with that block's own reason ("Ontario, Canada is not served at
  // launch."), so the person reads why; the owner's per-country switch carries none and keeps its general sentence.
  const refused = (decision: { code: string; reason: string }) =>
    paused(decision.code)
      ? pausedError()
      : new SignUpError(decision.reason.trim() || 'We cannot open accounts for this country right now.', 'identity.region_blocked');
  if (closed(subdivision ?? country)) throw blocked();
  const home = access(country);
  if (!home.allowed) throw refused(home);
  if (!subdivision && hasSubdivisionRows(country)) {
    throw new SignUpError('Choose the state or province you live in.', 'identity.subdivision_required');
  }
  if (subdivision) {
    const residence = access(subdivision);
    if (!residence.allowed) throw refused(residence);
  }

  // The US-person question (a US citizen, green-card holder or US resident, wherever they live), read from the person's
  // own answer. Unanswered is refused, never taken as no. A yes is refused where the owner's lists block the US; where
  // they do not, it passes.
  if (typeof input.usPerson !== 'boolean') {
    throw new SignUpError('Answer whether you are a US person before we can open an account.', 'identity.us_person_unanswered');
  }
  if (input.usPerson) {
    const us = access('US');
    if (!us.allowed) {
      if (paused(us.code)) throw pausedError();
      throw new SignUpError(
        `We cannot open accounts for US persons (US citizens, green-card holders and US residents, wherever they live). ${us.reason.trim()}`.trim(),
        'identity.us_person_blocked',
      );
    }
  }

  // Citizenship, wherever the person lives: the owner's sign-up off switch, the per-country switch with the identity
  // module's rules (business blocks such as the US, OWNER 237), as before, and then the sanctions screening list, which
  // also reads subdivision rows (1.6 (c)). Serving a US citizen who lives elsewhere would need an owner decision.
  if (nationality) {
    if (closed(nationality)) throw blocked();
    const national = access(nationality);
    if (!national.allowed) throw paused(national.code) ? pausedError() : blocked();
    const citizenship = checkCitizenship({ citizenship: nationality });
    if (!citizenship.allowed) throw paused(citizenship.code) ? pausedError() : blocked();
  }
  return country;
}

const EXPIRED = 'This sign-up has expired. Enter your email again.';

/**
 * The last step: a proved new address (`openSignUp`, login-code.ts) gives its details and the account is made. Eligibility
 * first (age, country, nationality, US person), then the password; a refusal makes nothing and keeps the ticket, so the
 * person can correct it. `create` inserts the account in the transaction that spends the ticket, so a crash leaves either
 * no account and a usable ticket, or an account and a spent one.
 */
export async function finishSignUp(
  deps: SignUpDeps,
  { ticket, details: input }: { readonly ticket: SignUpTicket; readonly details: SignUpDetails },
  create: (tx: Queryable, account: SignUpAccount) => Promise<string>,
): Promise<{ userId: string; account: SignUpAccount }> {
  const now = deps.now();
  if (!deps.subjectKey || deps.subjectKey.length < 32) {
    deps.log.warn({ missing: ['subject-key'] }, 'identity.signup_unwired');
    throw new SignUpError('Sign-up is not available yet.', 'identity.signup_unwired');
  }
  const email = input.email.trim();
  const held = {
    flowId: ticket.flowId,
    ticketHash: signUpTicketHash(deps.subjectKey, ticket.ticket),
    subjectHash: flowSubjectHash(deps.subjectKey, email),
  };
  // Before anything costly: only a browser that proved this address gets its details read or a password hashed.
  await openFlow(deps.sql, held, now);
  const country = assertEligible(deps, input, now);
  const handle = input.handle ?? `trader_${randomBytes(6).toString('hex')}`;
  try {
    assertPasswordShape(input.password);
    assertPasswordNotIdentity(input.password, { handle, email });
    assertPasswordNotBreached(input.password);
  } catch (err) {
    if (err instanceof WeakPasswordError) throw new SignUpError(err.message, err.code);
    throw err;
  }
  const account: SignUpAccount = { handle, email, passwordHash: await hashPassword(input.password), country };
  const birth = deps.birthDateKey ? sealBirthDate(deps.birthDateKey, input.dateOfBirth.trim()) : null;

  const userId = await transaction(
    deps.sql,
    async (tx) => {
      await openFlow(tx, held, now);
      const id = await create(tx, account);
      await tx`UPDATE users SET email_verified_at = ${now} WHERE id = ${id}`;
      if (birth)
        await tx`INSERT INTO birth_dates (user_id, ciphertext, nonce, created_at) VALUES (${id}, ${birth.ciphertext}, ${birth.nonce}, ${now})`;
      await tx`UPDATE profiles SET account_type = ${input.accountType} WHERE user_id = ${id}`;
      await tx`UPDATE auth_flows SET status = 'consumed', consumed_at = ${now}, user_id = ${id} WHERE id = ${ticket.flowId}`;
      return id;
    },
    { isolation: 'read committed' },
  );
  return { userId, account };
}

/** Locks the open sign-up this ticket and address belong to, or refuses. Held until the caller's transaction ends. */
async function openFlow(sql: Queryable, held: { flowId: string; ticketHash: string; subjectHash: string }, now: Date): Promise<void> {
  const rows = await sql<Array<{ status: string; expires_at: Date }>>`
    SELECT status, expires_at FROM auth_flows
    WHERE id = ${held.flowId} AND kind = 'signup' AND code_hash = ${held.ticketHash} AND subject_hash = ${held.subjectHash}
    FOR UPDATE
  `;
  if (rows[0]?.status === 'consumed') throw new SignUpError('This sign-up is finished. Sign in instead.', 'identity.signup_code_used');
  if (!rows[0] || new Date(rows[0].expires_at) <= now) throw new SignUpError(EXPIRED, 'identity.signup_expired');
}
