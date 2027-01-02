import { createHmac, randomBytes } from 'node:crypto';
import { checkAccess, checkCitizenship, hasSubdivisionRows, isSubdivisionCode, regionCodeChain } from '@intafaced/config';
import { transaction, type Queryable } from '@intafaced/db';
import type { Sql } from 'postgres';
import { flowSubjectHash } from './password-reset.js';
import { sealBirthDate } from '../kyc/birth-date.js';
import { assertPasswordNotBreached, assertPasswordNotIdentity, assertPasswordShape, hashPassword, WeakPasswordError } from './passwords.js';
import { ACCOUNT_TYPES } from '@intafaced/contracts/identity-call-schemas';
import { readsAsOurs } from '@intafaced/contracts/our-names';

export type AccountType = (typeof ACCOUNT_TYPES)[number];

const MAX_MIN_AGE = 25;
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
  readonly closedCountries?: readonly string[] | undefined;
  readonly birthDateKey?: Buffer | null | undefined;
}

export interface SignUpDeps extends SignUpPolicy {
  readonly sql: Sql;
  readonly subjectKey: string | undefined;
  readonly now: () => Date;
  readonly log: { warn(obj: Record<string, unknown>, msg: string): void };
}

export interface SignUpTicket {
  readonly flowId: string;
  readonly ticket: string;
}

export interface SignUpDetails {
  readonly email: string;
  readonly handle?: string | undefined;
  /** Left out: the account has no password. */
  readonly password?: string | undefined;
  readonly country: string;
  readonly subdivision?: string | undefined;
  readonly nationality?: string | undefined;
  readonly usPerson?: boolean | undefined;
  readonly dateOfBirth: string;
  readonly accountType: AccountType;
}

export interface SignUpAccount {
  readonly handle: string;
  readonly email: string;
  readonly passwordHash: string;
  /** False: the hash is of something nobody knows. */
  readonly passwordSet: boolean;
  readonly country: string;
}

function intIn(value: number | undefined, min: number, max: number): number | undefined {
  if (value === undefined || !Number.isInteger(value) || value < min || value > max) return undefined;
  return value;
}

export function countryCode(value: string): string | undefined {
  const code = value.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code) || NOT_COUNTRIES.has(code)) return undefined;
  return REGION_NAMES.of(code) === code ? undefined : code;
}

function subdivisionCode(value: string): string | undefined {
  const code = value.trim().toUpperCase();
  return isSubdivisionCode(code) && countryCode(regionCodeChain(code)[1]!) ? code : undefined;
}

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

export function signUpTicketHash(subjectKey: string, ticket: string): string {
  return createHmac('sha256', subjectKey).update(`signup-ticket:${ticket}`).digest('hex');
}

export function countryListUnset(): boolean {
  const { code } = checkAccess({ module: 'identity', region: 'DE', plane: 'fiat', kycTier: 'none' });
  return code === 'denied.screening_unconfigured' || code === 'denied.screening_fixture';
}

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
  const closed = (region: string): boolean => regionCodeChain(region).some((c) => closedSet.has(c));
  const access = (region: string) => checkAccess({ module: 'identity', region, plane: 'fiat', kycTier: 'none' });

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

export async function finishSignUp(
  deps: SignUpDeps,
  { ticket, details: input }: { readonly ticket: SignUpTicket; readonly details: SignUpDetails },
  create: CreateAccount,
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
  await openFlow(deps.sql, held, now);
  const country = assertEligible(deps, input, now);
  const handle = input.handle ?? `trader_${randomBytes(6).toString('hex')}`;
  if (readsAsOurs(handle)) throw new SignUpError('That handle is taken', 'auth.handle_taken');
  try {
    if (input.password !== undefined) {
      assertPasswordShape(input.password);
      assertPasswordNotIdentity(input.password, { handle, email });
      assertPasswordNotBreached(input.password);
    }
  } catch (err) {
    if (err instanceof WeakPasswordError) throw new SignUpError(err.message, err.code);
    throw err;
  }
  const account: SignUpAccount = { handle, email, ...(await keptPassword(input.password)), country };
  const write = accountWriter(deps, input, now);

  const userId = await transaction(
    deps.sql,
    async (tx) => {
      await openFlow(tx, held, now);
      const id = await write(tx, await create(tx, account));
      await tx`UPDATE auth_flows SET status = 'consumed', consumed_at = ${now}, user_id = ${id} WHERE id = ${ticket.flowId}`;
      return id;
    },
    { isolation: 'read committed' },
  );
  return { userId, account };
}

/** An account without a password keeps the hash of something nobody knows, as one whose password was removed. */
const keptPassword = async (password: string | undefined): Promise<Pick<SignUpAccount, 'passwordHash' | 'passwordSet'>> => ({
  passwordHash: await hashPassword(password ?? randomBytes(32).toString('base64url')),
  passwordSet: password !== undefined,
});

type CreateAccount = (tx: Queryable, account: SignUpAccount) => Promise<string>;

function accountWriter(deps: SignUpDeps, input: Pick<SignUpDetails, 'dateOfBirth' | 'accountType'>, now: Date) {
  const birth = deps.birthDateKey ? sealBirthDate(deps.birthDateKey, input.dateOfBirth.trim()) : null;
  return async (tx: Queryable, id: string): Promise<string> => {
    await tx`UPDATE users SET email_verified_at = ${now} WHERE id = ${id}`;
    if (birth)
      await tx`INSERT INTO birth_dates (user_id, ciphertext, nonce, created_at) VALUES (${id}, ${birth.ciphertext}, ${birth.nonce}, ${now})`;
    await tx`UPDATE profiles SET account_type = ${input.accountType} WHERE user_id = ${id}`;
    return id;
  };
}

type TestPerson = { readonly country: string; readonly dateOfBirth: string };

/**
 * The TEST person's answers, for an address whose owner passed the outer login. They go through the same age, country and
 * list checks as anybody's, so a blank list refuses here too. They have no password until they add one.
 */
export const testPersonDetails = (email: string, person: TestPerson): SignUpDetails => ({
  ...person,
  email,
  usPerson: false,
  accountType: 'individual',
});

/** An account for an address that passed the outer login. */
export async function openOuterLoginAccount(
  deps: SignUpDeps,
  { email, person }: { readonly email: string; readonly person: TestPerson },
  create: CreateAccount,
): Promise<{ userId: string; account: SignUpAccount }> {
  const now = deps.now();
  const details = testPersonDetails(email, person);
  const country = assertEligible(deps, details, now);
  const handle = `trader_${randomBytes(6).toString('hex')}`;
  const account: SignUpAccount = { handle, email, ...(await keptPassword(details.password)), country };
  const write = accountWriter(deps, details, now);
  const userId = await transaction(deps.sql, async (tx) => write(tx, await create(tx, account)), { isolation: 'read committed' });
  return { userId, account };
}

async function openFlow(sql: Queryable, held: { flowId: string; ticketHash: string; subjectHash: string }, now: Date): Promise<void> {
  const rows = await sql<Array<{ status: string; expires_at: Date }>>`
    SELECT status, expires_at FROM auth_flows
    WHERE id = ${held.flowId} AND kind = 'signup' AND code_hash = ${held.ticketHash} AND subject_hash = ${held.subjectHash}
    FOR UPDATE
  `;
  if (rows[0]?.status === 'consumed') throw new SignUpError('This sign-up is finished. Sign in instead.', 'identity.signup_code_used');
  if (!rows[0] || new Date(rows[0].expires_at) <= now) throw new SignUpError(EXPIRED, 'identity.signup_expired');
}
