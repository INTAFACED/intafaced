import { createHash } from 'node:crypto';
import { checkAccess, type KycTier } from '@intafaced/config';
import { transaction, type Queryable } from '@intafaced/db';
import type { Sql } from 'postgres';
import { z } from 'zod';
import { countryCode } from '../auth/sign-up.js';
import { capabilitiesOfLevel, grantOnApproval, markRequested, type KycCapabilityMap } from './capabilities.js';
import type { KycCapability } from '@intafaced/contracts';
import { approveKycCase, openKycCase } from './cases.js';
import { openBirthDate } from './birth-date.js';
import { decryptDocument, encryptDocument } from './document-crypto.js';

export type TradingCheckErrorCode =
  | 'kyc.screening_list_unset'
  | 'kyc.trading_checks_unconfigured'
  | 'kyc.date_of_birth_unknown'
  | 'kyc.country_unconfirmed'
  | 'kyc.country_invalid'
  | 'kyc.country_unknown'
  | 'kyc.country_mismatch'
  | 'kyc.region_blocked'
  | 'kyc.legal_name_invalid'
  | 'kyc.level_held';

export class TradingCheckError extends Error {
  constructor(
    message: string,
    readonly code: TradingCheckErrorCode,
  ) {
    super(message);
    this.name = 'TradingCheckError';
  }
}

export const TRADING_CHECKS_REVIEWER = 'trading-checks';

export const TRADING_CAPABILITIES: readonly KycCapability[] = ['trade_crypto'];

function tradingCapabilityMap(map: KycCapabilityMap): KycCapabilityMap {
  return new Map([['basic', capabilitiesOfLevel(map, 'basic').filter((cap) => TRADING_CAPABILITIES.includes(cap))]]);
}

export interface SanctionsPerson {
  readonly legalName: string;
  readonly dateOfBirth: string;
  readonly country: string;
}

export interface SanctionsPersonList {
  readonly label: string;
  readonly entries: readonly SanctionsPerson[];
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TEST_LABEL = /^TEST\b/;

function screeningName(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function parseSanctionsPersonsList(raw: string | undefined, appEnv: string | undefined): SanctionsPersonList | null {
  const setting = 'IDENTITY_SANCTIONS_PERSONS_LIST';
  if (raw === undefined || raw.trim() === '') return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (cause) {
    throw new Error(`${setting} must be a JSON object with a label and entries`, { cause });
  }
  const value = (parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}) as { label?: unknown; entries?: unknown };
  if (typeof value.label !== 'string' || value.label.trim() === '') throw new Error(`${setting} needs a label naming its source`);
  if (!Array.isArray(value.entries) || value.entries.length === 0) throw new Error(`${setting} must list at least one entry`);
  if (TEST_LABEL.test(value.label.trim()) && appEnv !== 'dev' && appEnv !== 'test')
    throw new Error(`${setting} is a TEST list, refused outside APP_ENV dev or test`);
  const entries = value.entries.map((row, i) => {
    const r = (row && typeof row === 'object' ? row : {}) as Record<string, unknown>;
    const name = typeof r.legalName === 'string' ? screeningName(r.legalName) : '';
    const country = typeof r.country === 'string' ? countryCode(r.country) : undefined;
    if (!name || typeof r.dateOfBirth !== 'string' || !DATE.test(r.dateOfBirth) || !country)
      throw new Error(`${setting}: entry ${i + 1} needs a legalName, a dateOfBirth (YYYY-MM-DD) and a country`);
    return { legalName: name, dateOfBirth: r.dateOfBirth, country };
  });
  return { label: value.label.trim(), entries };
}

/** The same for the same people, in whatever order they are listed. */
function digestOf(list: SanctionsPersonList): string {
  const people = list.entries.map((e) => JSON.stringify([e.legalName, e.dateOfBirth, e.country]));
  return createHash('sha256')
    .update([...new Set(people)].sort().join('\n'))
    .digest('hex');
}

function screenPerson(list: SanctionsPersonList, person: SanctionsPerson): 'clear' | 'hit' {
  const name = screeningName(person.legalName);
  const country = person.country.toUpperCase();
  return list.entries.some((e) => e.legalName === name && e.dateOfBirth === person.dateOfBirth && e.country === country) ? 'hit' : 'clear';
}

export async function tradingOnly(sql: Sql, userId: string): Promise<boolean> {
  const rows = await sql<Array<{ reviewed_by: string | null }>>`
    SELECT reviewed_by FROM kyc_records
    WHERE user_id = ${userId} AND status = 'approved' AND (expires_at IS NULL OR expires_at > now())`;
  return rows.length > 0 && rows.every((r) => r.reviewed_by === TRADING_CHECKS_REVIEWER);
}

function screeningCountry(recorded: string | null, submitted: string): string {
  const onRecord = countryCode(recorded ?? '');
  if (!onRecord)
    throw new TradingCheckError('We do not have the country you gave at sign-up. Ask Support to add it.', 'kyc.country_unknown');
  if (countryCode(submitted) !== onRecord)
    throw new TradingCheckError(
      'The country must be the one you gave at sign-up. To change where you live, ask Support.',
      'kyc.country_mismatch',
    );
  return onRecord;
}

export function assertLegalName(value: string): string {
  const legalName = value.trim().replace(/\s+/g, ' ');
  if (legalName.length < 2 || legalName.length > 200 || !/\p{L}/u.test(legalName))
    throw new TradingCheckError('Enter your legal name as you use it.', 'kyc.legal_name_invalid');
  return legalName;
}

function tradingCheckKey(userId: string): string {
  return `kyc:trading-checks:${userId}`;
}

export interface TradingChecksView {
  readonly state: 'not_run' | 'cleared' | 'held';
  readonly country: string | null;
  readonly listSet: boolean;
}

export interface TradingChecksResult {
  readonly outcome: 'cleared' | 'held';
  readonly recordId: string;
  readonly fresh: boolean;
}

export interface TradingChecksDeps {
  readonly key: Buffer | null;
  readonly list: SanctionsPersonList | null;
  readonly capabilities: KycCapabilityMap;
  readonly kycTier: (userId: string, sql: Queryable) => Promise<KycTier>;
  readonly now?: () => Date;
}

const keptName = z.object({ legalName: z.string() });

type Row = { outcome: 'cleared' | 'held'; record_id: string };

/** People who sign up in the same moment collide here, and the database lets one through at a time. Who gives up can't trade. */
const inTurn = <T>(sql: Sql, step: Parameters<typeof transaction<T>>[1]): Promise<T> => transaction(sql, step, { maxAttempts: 12 });

export class TradingChecksDesk {
  constructor(
    private readonly sql: Sql,
    private readonly deps: TradingChecksDeps,
  ) {}

  private requireKey(): Buffer {
    if (!this.deps.key) throw new TradingCheckError('The trading checks are not configured', 'kyc.trading_checks_unconfigured');
    return this.deps.key;
  }

  async read(userId: string): Promise<TradingChecksView> {
    const [row] = await this.sql<Row[]>`SELECT outcome, record_id FROM trading_checks WHERE user_id = ${userId}`;
    const [profile] = await this.sql<Array<{ region: string | null }>>`SELECT region FROM profiles WHERE user_id = ${userId}`;
    return { state: row?.outcome ?? 'not_run', country: countryCode(profile?.region ?? '') ?? null, listSet: this.deps.list !== null };
  }

  async run(userId: string, input: { legalName: string; country: string; confirmed: boolean }): Promise<TradingChecksResult> {
    const key = this.requireKey();
    const legalName = assertLegalName(input.legalName);
    const submitted = countryCode(input.country);
    if (!submitted) throw new TradingCheckError('Choose the country you live in from the list.', 'kyc.country_invalid');
    if (!input.confirmed) throw new TradingCheckError('Confirm the country you live in.', 'kyc.country_unconfirmed');
    const now = this.deps.now?.() ?? new Date();

    const outcome = await inTurn(this.sql, async (tx): Promise<TradingChecksResult & { jurisdiction?: string }> => {
      await tx`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
      const [prior] = await tx<Row[]>`SELECT outcome, record_id FROM trading_checks WHERE business_key = ${tradingCheckKey(userId)}`;
      if (prior) return { outcome: prior.outcome, recordId: prior.record_id, fresh: false };
      const held = await this.deps.kycTier(userId, tx);
      if (held !== 'none') throw new TradingCheckError('Your account is already verified for trading.', 'kyc.level_held');
      const list = this.deps.list;
      if (!list) throw new TradingCheckError('The trading checks are paused: no list is set.', 'kyc.screening_list_unset');
      const [profile] = await tx<Array<{ region: string | null }>>`SELECT region FROM profiles WHERE user_id = ${userId}`;
      const country = screeningCountry(profile?.region ?? null, submitted);
      const decision = checkAccess({ module: 'identity', region: country, plane: 'fiat', kycTier: 'none' });
      if (!decision.allowed) {
        if (decision.code === 'denied.screening_unconfigured' || decision.code === 'denied.screening_fixture')
          throw new TradingCheckError('The trading checks are paused: no list is set.', 'kyc.screening_list_unset');
        throw new TradingCheckError('This country is not served, so trading is not offered there.', 'kyc.region_blocked');
      }
      const [birth] = await tx<
        Array<{ ciphertext: Buffer; nonce: Buffer }>
      >`SELECT ciphertext, nonce FROM birth_dates WHERE user_id = ${userId}`;
      if (!birth) throw new TradingCheckError('We do not have your date of birth. Ask Support to add it.', 'kyc.date_of_birth_unknown');
      const dateOfBirth = openBirthDate(key, birth);

      const result = screenPerson(list, { legalName, dateOfBirth, country }) === 'clear' ? 'cleared' : 'held';
      const [record] = await tx<Array<{ id: string; created_at: Date }>>`
        INSERT INTO kyc_records (user_id, tier, jurisdiction, provider_ref, status, reviewed_by, reviewed_at)
        VALUES (${userId}, 'basic', ${country}, NULL, ${result === 'cleared' ? 'approved' : 'pending'},
          ${result === 'cleared' ? TRADING_CHECKS_REVIEWER : null}, ${result === 'cleared' ? now : null})
        RETURNING id, created_at`;
      const recordId = record!.id;
      const caseId = await openKycCase(tx, { id: recordId, userId, tier: 'basic', createdAt: record!.created_at });
      if (result === 'cleared') {
        await approveKycCase(
          tx,
          { id: recordId, userId, status: 'pending', createdAt: record!.created_at, reviewedAt: null },
          { by: TRADING_CHECKS_REVIEWER, at: now },
        );
        await grantOnApproval(tx, tradingCapabilityMap(this.deps.capabilities), {
          userId,
          tier: 'basic',
          caseId,
          by: TRADING_CHECKS_REVIEWER,
          at: now,
        });
      } else {
        await markRequested(tx, tradingCapabilityMap(this.deps.capabilities), { userId, tier: 'basic', heldTier: 'none', caseId, at: now });
      }
      const name = encryptDocument(key, Buffer.from(JSON.stringify({ legalName }), 'utf8'));
      await tx`
        INSERT INTO trading_checks (user_id, business_key, outcome, country, record_id, name_ciphertext, name_nonce, created_at, screened_list)
        VALUES (${userId}, ${tradingCheckKey(userId)}, ${result}, ${country}, ${recordId}, ${name.ciphertext}, ${name.nonce}, ${now}, ${digestOf(list)})`;
      return { outcome: result, recordId, fresh: true, jurisdiction: country };
    });
    return { outcome: outcome.outcome, recordId: outcome.recordId, fresh: outcome.fresh };
  }

  /**
   * Everybody who was cleared against another list than today's is screened against today's. Whoever is on it now is held: what was approved ends at
   * once, and a case of its own waits for the compliance desk. Two that run at the same time screen nobody twice.
   */
  async screenAgain(limit = 200): Promise<{ readonly screened: number; readonly held: number; readonly unreadable: number }> {
    const { list, key } = this.deps;
    const done = { screened: 0, held: 0, unreadable: 0 };
    if (!list || !key) return done;
    const today = { list, digest: digestOf(list) };
    let after = '00000000-0000-0000-0000-000000000000';
    // Back on the list they were cleared against, nobody is due, so the loop below would leave their mark.
    await this
      .sql`UPDATE trading_checks SET unreadable_since = NULL WHERE unreadable_since IS NOT NULL AND screened_list = ${today.digest}`;
    for (;;) {
      const due = await this.sql<Array<{ user_id: string }>>`
        SELECT user_id FROM trading_checks
        WHERE outcome = 'cleared' AND screened_list IS DISTINCT FROM ${today.digest} AND user_id > ${after}
        ORDER BY user_id LIMIT ${limit}`;
      if (due.length === 0) return done;
      for (const { user_id: userId } of due) {
        after = userId;
        const said = await this.screenOneAgain(userId, today, key);
        // They stay cleared, and somebody has to look: the founders' alarm reads this (tooling/alarm/facts.mjs).
        await this.sql`
          UPDATE trading_checks SET unreadable_since = CASE WHEN ${said === 'unreadable'} THEN coalesce(unreadable_since, now()) END
          WHERE user_id = ${userId} AND (unreadable_since IS NOT NULL) IS DISTINCT FROM ${said === 'unreadable'}`;
        if (said === 'held') done.held++;
        if (said === 'unreadable') done.unreadable++;
        else if (said !== 'not_due') done.screened++;
      }
    }
  }

  private async screenOneAgain(
    userId: string,
    { list, digest }: { readonly list: SanctionsPersonList; readonly digest: string },
    key: Buffer,
  ): Promise<'cleared' | 'held' | 'not_due' | 'unreadable'> {
    return inTurn(this.sql, async (tx) => {
      const [user] = await tx<Array<{ status: string }>>`SELECT status FROM users WHERE id = ${userId} FOR UPDATE`;
      // A closed account can't trade, so nobody has to look. It stays due, and counts again from the next round if it is reopened.
      const unread = user?.status === 'closed' ? 'not_due' : 'unreadable';
      const [row] = await tx<Array<{ country: string; name_ciphertext: Buffer; name_nonce: Buffer }>>`
        SELECT country, name_ciphertext, name_nonce FROM trading_checks
        WHERE user_id = ${userId} AND outcome = 'cleared' AND screened_list IS DISTINCT FROM ${digest} FOR UPDATE`;
      if (!row) return 'not_due';
      const [birth] = await tx<
        Array<{ ciphertext: Buffer; nonce: Buffer }>
      >`SELECT ciphertext, nonce FROM birth_dates WHERE user_id = ${userId}`;
      if (!birth) return unread;
      let person: SanctionsPerson;
      try {
        const name = keptName.parse(JSON.parse(decryptDocument(key, row.name_ciphertext, row.name_nonce).toString('utf8')));
        person = { legalName: assertLegalName(name.legalName), dateOfBirth: openBirthDate(key, birth), country: row.country };
      } catch {
        return unread;
      }
      if (screenPerson(list, person) === 'clear') {
        await tx`UPDATE trading_checks SET screened_list = ${digest} WHERE user_id = ${userId}`;
        return 'cleared';
      }
      const now = this.deps.now?.() ?? new Date();
      await tx`
        UPDATE kyc_records SET expires_at = ${now}
        WHERE user_id = ${userId} AND status = 'approved' AND (expires_at IS NULL OR expires_at > ${now})`;
      const [record] = await tx<Array<{ id: string; created_at: Date }>>`
        INSERT INTO kyc_records (user_id, tier, jurisdiction, status) VALUES (${userId}, 'basic', ${row.country}, 'pending')
        RETURNING id, created_at`;
      if (!record) throw new Error('the case of a hit was not written');
      const caseId = await openKycCase(tx, { id: record.id, userId, tier: 'basic', createdAt: record.created_at });
      await markRequested(tx, tradingCapabilityMap(this.deps.capabilities), { userId, tier: 'basic', heldTier: 'none', caseId, at: now });
      await tx`
        UPDATE trading_checks SET outcome = 'held', record_id = ${record.id}, screened_list = ${digest} WHERE user_id = ${userId}`;
      return 'held';
    });
  }
}
