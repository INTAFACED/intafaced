import { callHttpRecord } from '@intafaced/contracts/procedure-http';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import type { GroupPage, GroupPageChange, LedGroup } from '@intafaced/contracts/trade-group-page';
import {
  PARTNER_DESK_CHANGE_GROUP_PAGE,
  PARTNER_DESK_GROUPS_LED,
  PARTNER_DESK_GROUP_BY_CODE,
  PARTNER_DESK_GROUP_OF_ACCOUNT,
  PARTNER_DESK_GROUP_PAGE,
  PARTNER_DESK_JOIN_FROM_APP,
  PARTNER_DESK_LEADERS_PART,
  PARTNER_DESK_LEAVE_FROM_APP,
  PARTNER_DESK_PLACED_ELSEWHERE,
  PARTNER_DESK_START_FROM_APP,
  PARTNER_DESK_TERMS_OF_ACCOUNT,
  deskTermsSchema,
} from '@intafaced/partner-desk-contract';
import type { DeskTerms, GroupInApp, OrdersPlacedElsewhere } from '@intafaced/partner-desk-contract';
import { parseAmount, type Amount } from '@intafaced/ledger-client/money';
import { builderFeeOnOrder, builderFeeSharesProblem, type BuilderFeeShare, type OrderBuilderFee } from '@intafaced/venue-contracts';
import type { Sql } from 'postgres';
import { z } from 'zod';

const BASES = ['answered', 'last_known', 'unknown', 'withheld'] as const;

/**
 * What the answer rests on. `unknown`: nobody could say, and nobody had ever said it before. `withheld`: the terms are known, and the exchange
 * refused an order for paying them, so orders go out without the part for a while.
 */
export interface DeskAnswer {
  readonly basis: (typeof BASES)[number];
  readonly terms: DeskTerms | null;
}

/** `to_report`: the order carries the part. `to_check`: it carries none, and it isn't certain that none is due. */
export type LeaderPartState = 'to_report' | 'to_check' | 'done' | 'missed' | 'report_refused';

/** Kept with an order whose fee is, or may be, a leader's in part. */
export interface LeaderPartNote extends DeskAnswer {
  readonly state: LeaderPartState;
}

export const leaderPartSchema = z.object({
  basis: z.enum(BASES),
  terms: deskTermsSchema.nullable(),
});

export class DeskUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DeskUnavailable';
  }
}

/** The desk's service took the call and said no to it: asking again brings the same answer. */
export class DeskRefused extends Error {
  constructor(
    why: string,
    /** The name it gave its refusal. */
    readonly code: string | null = null,
  ) {
    super(`not taken by svc-partner-desk: ${why}`);
    this.name = 'DeskRefused';
  }
}

export interface PartnerDesk {
  /** With `at`, who was a member at that moment. */
  terms(account: string, at?: Date): Promise<DeskTerms | null>;
  placedElsewhere(orders: OrdersPlacedElsewhere): Promise<void>;
}

/** Trading groups as somebody in the app meets them: see `groups.ts`. */
export interface DeskGroups {
  byCode(code: string): Promise<GroupInApp | null>;
  ofAccount(account: string): Promise<GroupInApp | null>;
  join(ask: { account: string; code: string; version: number; agreedMaxTenthsBp: number }): Promise<GroupInApp | null>;
  leave(ask: { account: string; code: string }): Promise<GroupInApp | null>;
  /** The part of our fee that a leader gets where nothing else was agreed, out of 100,000. Null: it isn't set. */
  leadersPart(): Promise<number | null>;
  /** The groups this account leads. */
  led(account: string): Promise<readonly LedGroup[]>;
  start(ask: { account: string; name: string; ledBy: string | null }): Promise<LedGroup>;
  /** Null to everybody but its leader and its members of this moment. */
  page(ask: { account: string; code: string }): Promise<PageOfGroup>;
  changePage(ask: { account: string; code: string; version: number; change: GroupPageChange }): Promise<PageOfGroup>;
}
export interface PageOfGroup {
  readonly page: GroupPage | null;
  /** The wallet whose results the page can show. */
  readonly leader: string | null;
}

const ABOUT_THEM: ReadonlySet<string> = new Set(['member.earns_from_desk', 'desk.name_not_yours']);
const codeIn = (detail: string): string | null => {
  try {
    return z.object({ code: z.string() }).parse(JSON.parse(detail)).code;
  } catch {
    return null;
  }
};

/** An order waits for this answer beside its other checks, so it gets little time. What is lost by that is found again: see `desk-orders.ts`. */
const TERMS_MS = 400;
const REPORT_MS = 5_000;
/** A new group is checked at the exchange first. */
const START_MS = 15_000;

export function createPartnerDeskClient(options: {
  readonly baseUrl: string;
  readonly internalSecret: string;
  readonly s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined;
  readonly fetchFn?: typeof globalThis.fetch;
}): PartnerDesk & DeskGroups {
  const sign = serviceCallSigner({
    service: 'svc-trade',
    audience: PARTNER_DESK_TERMS_OF_ACCOUNT.service,
    legacySecret: options.internalSecret,
    s2s: options.s2s,
  });
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const within =
    (ms: number): typeof fetch =>
    (input, init) =>
      fetchFn(input, { ...init, signal: AbortSignal.timeout(ms) });
  const errorOf = (_path: string, status: number, detail = '') => {
    const code = codeIn(detail);
    // It also says 403 when a wallet that the group pays wants to join it, or to a name that reads like ours. That is an answer about them, and none about us.
    const answered = status >= 400 && status < 500 && status !== 401 && status !== 429 && (status !== 403 || ABOUT_THEM.has(code ?? ''));
    return answered ? new DeskRefused(`it answered ${status}`, code) : new DeskUnavailable(`svc-partner-desk answered ${status}`);
  };
  const named = (error: unknown) =>
    error instanceof DeskUnavailable || error instanceof DeskRefused ? error : new DeskUnavailable('svc-partner-desk did not answer');
  const group = async (
    record:
      | typeof PARTNER_DESK_GROUP_BY_CODE
      | typeof PARTNER_DESK_GROUP_OF_ACCOUNT
      | typeof PARTNER_DESK_JOIN_FROM_APP
      | typeof PARTNER_DESK_LEAVE_FROM_APP,
    input: Parameters<typeof callHttpRecord<typeof record>>[1]['input'],
  ): Promise<GroupInApp | null> => {
    try {
      return (await callHttpRecord(record, { baseUrl: options.baseUrl, input, sign, errorOf, fetcher: within(REPORT_MS) })).group;
    } catch (error) {
      throw named(error);
    }
  };
  const asked = async <T>(ask: () => Promise<T>): Promise<T> => {
    try {
      return await ask();
    } catch (error) {
      throw named(error);
    }
  };
  const how = { baseUrl: options.baseUrl, sign, errorOf, fetcher: within(REPORT_MS) };
  return {
    async terms(account, at) {
      try {
        const reply = await callHttpRecord(PARTNER_DESK_TERMS_OF_ACCOUNT, {
          baseUrl: options.baseUrl,
          input: { account, ...(at ? { at: at.toISOString() } : {}) },
          sign,
          errorOf,
          fetcher: within(at ? REPORT_MS : TERMS_MS),
        });
        if (reply.account.toLowerCase() !== account.toLowerCase())
          throw new DeskUnavailable('svc-partner-desk answered for another account');
        return reply.terms;
      } catch (error) {
        throw named(error);
      }
    },
    async placedElsewhere(orders) {
      try {
        await callHttpRecord(PARTNER_DESK_PLACED_ELSEWHERE, {
          baseUrl: options.baseUrl,
          input: orders,
          sign,
          errorOf,
          fetcher: within(REPORT_MS),
        });
      } catch (error) {
        throw named(error);
      }
    },
    async leadersPart() {
      try {
        return (
          await callHttpRecord(PARTNER_DESK_LEADERS_PART, {
            baseUrl: options.baseUrl,
            input: {},
            sign,
            errorOf,
            fetcher: within(REPORT_MS),
          })
        ).usual;
      } catch (error) {
        throw named(error);
      }
    },
    byCode: (code) => group(PARTNER_DESK_GROUP_BY_CODE, { code }),
    ofAccount: (account) => group(PARTNER_DESK_GROUP_OF_ACCOUNT, { account }),
    join: (ask) => group(PARTNER_DESK_JOIN_FROM_APP, ask),
    leave: (ask) => group(PARTNER_DESK_LEAVE_FROM_APP, ask),
    led: (account) => asked(async () => (await callHttpRecord(PARTNER_DESK_GROUPS_LED, { ...how, input: { account } })).led),
    start: (ask) =>
      asked(async () => (await callHttpRecord(PARTNER_DESK_START_FROM_APP, { ...how, input: ask, fetcher: within(START_MS) })).group),
    page: (ask) => asked(() => callHttpRecord(PARTNER_DESK_GROUP_PAGE, { ...how, input: ask })),
    changePage: (ask) => asked(() => callHttpRecord(PARTNER_DESK_CHANGE_GROUP_PAGE, { ...how, input: ask })),
  };
}

export interface LastKnownTerms {
  read(account: string): Promise<DeskTerms | null>;
  write(account: string, terms: DeskTerms | null, at: Date): Promise<void>;
}

export class SqlLastKnownTerms implements LastKnownTerms {
  constructor(private readonly sql: Sql) {}

  async read(account: string) {
    const [row] = await this.sql<{ terms: unknown }[]>`SELECT terms FROM trade.partner_desk_terms WHERE account = ${account}`;
    return row?.terms ? deskTermsSchema.parse(row.terms) : null;
  }

  /** Most accounts are in no desk, and nothing is kept about them. Whoever leaves one is noted, or their old leader would be paid. */
  async write(account: string, terms: DeskTerms | null, at: Date) {
    if (terms === null)
      await this
        .sql`UPDATE trade.partner_desk_terms SET terms = NULL, read_at = ${at} WHERE account = ${account} AND terms IS NOT NULL AND read_at <= ${at}`;
    else
      await this.sql`
        INSERT INTO trade.partner_desk_terms (account, terms, read_at) VALUES (${account}, ${this.sql.json(terms)}::jsonb, ${at})
        ON CONFLICT (account) DO UPDATE SET terms = excluded.terms, read_at = excluded.read_at
        WHERE trade.partner_desk_terms.read_at <= excluded.read_at`;
  }
}

/** After this many questions without an answer in a row, orders don't ask for a while. */
const SILENT_AFTER = 3;
const SILENT_MS = 5_000;
const KEPT_ACCOUNTS = 10_000;
const WITHHELD_MS = 60 * 60_000;
const versionOf = (terms: DeskTerms) => `${terms.deskId} ${terms.version}`;

/** What an account's orders carry for the leader of its desk. It never throws, and it never keeps an order waiting for longer than one question. */
export class LeaderParts {
  private failures = 0;
  private silentUntil = 0;
  private readonly recent = new Map<string, { at: number; terms: DeskTerms | null; written: string | null }>();

  constructor(
    private readonly deps: {
      readonly desk: Pick<PartnerDesk, 'terms'>;
      readonly lastKnown: LastKnownTerms;
      readonly now: () => Date;
      readonly warn: (message: string, detail: Record<string, unknown>) => void;
    },
  ) {}

  private readonly withheld = new Map<string, number>();

  /** What the desk's service just said about an account when it joined or left. Their next order goes by it, also when nobody answers then. */
  told(owner: string, terms: DeskTerms | null): void {
    this.keep(owner.toLowerCase(), terms, this.deps.now());
  }

  /** The exchange refused an order for whom it would have paid. A member can always trade, so the next ones carry no part, and what is due is noted. */
  refusedByVenue(terms: DeskTerms): void {
    this.withheld.set(versionOf(terms), this.deps.now().getTime() + WITHHELD_MS);
  }

  /** `maxAgeMs`: an answer that is this old is good enough, for what only shows a price. */
  async of(owner: string, maxAgeMs = 0): Promise<DeskAnswer> {
    const answer = await this.asked(owner, maxAgeMs);
    const withheld = answer.terms !== null && (this.withheld.get(versionOf(answer.terms)) ?? 0) > this.deps.now().getTime();
    return withheld ? { ...answer, basis: 'withheld' } : answer;
  }

  private async asked(owner: string, maxAgeMs: number): Promise<DeskAnswer> {
    const account = owner.toLowerCase();
    const now = this.deps.now();
    const known = this.recent.get(account);
    if (known && maxAgeMs > 0 && now.getTime() - known.at <= maxAgeMs) return { basis: 'answered', terms: known.terms };
    if (now.getTime() < this.silentUntil) return this.lastKnown(account);
    try {
      const terms = await this.deps.desk.terms(account);
      this.failures = 0;
      this.keep(account, terms, now);
      return { basis: 'answered', terms };
    } catch (error) {
      this.failures += 1;
      if (this.failures >= SILENT_AFTER) {
        this.failures = 0;
        this.silentUntil = this.deps.now().getTime() + SILENT_MS;
      }
      this.deps.warn('trade.partner_desk.no_answer', { message: String(error) });
      return this.lastKnown(account);
    }
  }

  private keep(account: string, terms: DeskTerms | null, now: Date): void {
    const text = JSON.stringify(terms);
    const before = this.recent.get(account);
    if (this.recent.size >= KEPT_ACCOUNTS) this.recent.clear();
    this.recent.set(account, { at: now.getTime(), terms, written: text });
    if (before?.written === text) return;
    // The order doesn't wait for this. If it fails, the next answer writes it.
    this.deps.lastKnown.write(account, terms, now).catch((error: unknown) => {
      this.recent.delete(account);
      this.deps.warn('trade.partner_desk.terms_not_kept', { message: String(error) });
    });
  }

  private async lastKnown(account: string): Promise<DeskAnswer> {
    try {
      const terms = await this.deps.lastKnown.read(account);
      // That somebody was in no desk some time ago says little: they can have joined since.
      return terms ? { basis: 'last_known', terms } : { basis: 'unknown', terms: null };
    } catch {
      return { basis: 'unknown', terms: null };
    }
  }
}

/** External: A tenth of a basis point, the unit of a venue's builder fee. */
const TENTH_BPS = parseAmount('0.1');

export const sharesOf = (terms: DeskTerms | null): readonly BuilderFeeShare[] =>
  (terms?.recipients ?? []).map((one) => ({ address: one.address.toLowerCase(), perHundredThousand: one.share }));

/**
 * Our fee as this account's desk has it: never above what its owner agreed to, and with the leader's part in it. When the part can't be
 * signed (the terms name another builder than ours), the fee stays whole and `partOf` says that something is open.
 */
export function withLeadersPart(fee: OrderBuilderFee, { basis, terms }: DeskAnswer): OrderBuilderFee {
  if (!terms) return fee;
  const most: Amount = BigInt(terms.agreedMaxTenthsBp) * TENTH_BPS;
  const feeBps = fee.feeBps < most ? fee.feeBps : most;
  const carried = { builder: fee.builder, feeBps, shares: sharesOf(terms) };
  if (feeBps <= 0n || basis === 'withheld') return { ...fee, feeBps };
  const fits = terms.builder.toLowerCase() === fee.builder.toLowerCase() && builderFeeSharesProblem(carried) === null;
  return fits ? builderFeeOnOrder(carried) : { ...fee, feeBps };
}

/** What stays to do about the leader's part of an order with this fee. Null: nothing, and that is certain. */
export function partOf(fee: OrderBuilderFee | null, answer: DeskAnswer): LeaderPartNote | null {
  if (!fee || fee.feeBps <= 0n) return null;
  if (fee.shares) return { ...answer, state: 'to_report' };
  return answer.basis === 'answered' && answer.terms === null ? null : { ...answer, state: 'to_check' };
}
