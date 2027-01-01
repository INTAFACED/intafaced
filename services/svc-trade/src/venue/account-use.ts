import type { Sql, TransactionSql } from 'postgres';
import { z } from 'zod';
import type { PreparedVenueAction, VenueIntentKind } from '@intafaced/venue-contracts';
import type { Decision } from './by-itself.js';

type Db = Sql | TransactionSql;

/** The keys of the two moves that the service itself asks somebody to sign: money for a run, and its money home. */
export const FUND_PREFIX = 'algo:fund:';
export const HOME_PREFIX = 'own:move:back:';
/** An order of theirs that closes what a run left open. It can still arrive for a while, so it has its account like a move. */
export const CLOSE_PREFIX = 'run-close:';
/** All permissions of strategies have this one name at the exchange, so a new one takes the place of whichever stands on the account. */
export const STRATEGY_AGENT = 'strategy';
const PERMISSION_PREFIX = 'algo:deploy:signals:';

/** A start that was given an account this long ago and went no further is gone, and its process with it. */
const GIVEN_FOR_MS = 60_000;

/** An account beside somebody's main one. */
export interface AccountBeside {
  readonly venueId: string;
  readonly subAccount: string;
}

/**
 * Whose an account is right now. `run`: a run trades on it, waits for a signature, or has something left to close or to hear about. `move`: money for
 * it or from it was signed for, or an order that closes what is left there, and nobody knows yet what became of that. `permission`: a strategy's
 * permission to trade there was signed for, and may still arrive: then it would take the place of the next one's. Money isn't held back by it.
 * `start`: it is being given to a run that doesn't stand yet.
 */
export interface AccountUse {
  readonly subAccount: string;
  readonly is: 'run' | 'move' | 'permission' | 'start';
  /** The run, the key of the move or of the permission, or the run that is being started. */
  readonly who: string;
  /** Of a run: it waits for a signature, it trades, or it is stopped and has something left to close or to hear about. Null for everything else. */
  readonly stage: 'starts' | 'trades' | 'ends' | null;
  /** Of a run: it copies a trader. */
  readonly isCopy?: boolean;
}

/** Money on its way, and no order that closes. An order that closes takes no money along, so it needn't wait for that. */
export const movesMoney = ({ is, who }: AccountUse): boolean => is === 'move' && !who.startsWith(CLOSE_PREFIX);

/** Whoever asked for the account doesn't get it. */
export class AccountInUse extends Error {
  constructor(
    readonly by: AccountUse | null,
    why = by === null
      ? 'the run that this is for is over, so nothing was sent'
      : `the account belongs to a ${by.is} right now, so nothing was sent`,
  ) {
    super(why);
    this.name = 'AccountInUse';
  }
}

const UseRow = z.object({
  sub_account: z.string(),
  is: z.enum(['run', 'move', 'permission', 'start']),
  who: z.string(),
  stage: z.enum(['starts', 'trades', 'ends']).nullable(),
  is_copy: z.boolean(),
});

/** Of a run `s` with its record `r`: it trades, waits for a signature, or has something left to close or to hear about. */
export const mayStillSend = (db: Db) => db`(r.state IN ('signing', 'running', 'unknown') OR s.wants_flat OR EXISTS (
  SELECT 1 FROM trade.quant_live_run_orders o WHERE o.user_id = s.user_id AND o.run_id = s.run_id AND o.settled_at IS NULL))`;

/**
 * The one place that says whether an account may be given to a run, get money, be emptied, or be traded on by hand: only while nothing in this list is
 * somebody else's.
 * It reads what really stands. A move that was signed and has no definite answer owns its account, whoever asks and whatever became of its run, and
 * nothing but that answer frees it (`UserVenueDoor.answerOfMove`). So a move that was signed needs no note of its own that somebody could delete.
 */
export async function usesOf(
  db: Db,
  where: { readonly venueId: string; /** Left out: every kind of use. */ readonly only?: readonly AccountUse['is'][] } & (
    { readonly subAccount: string } | { readonly userId: string }
  ),
  at: Date,
): Promise<readonly AccountUse[]> {
  const { venueId, only = ['run', 'move', 'permission', 'start'] } = where;
  const [one, person] = 'subAccount' in where ? [where.subAccount.toLowerCase(), null] : [null, where.userId];
  const there = `${venueId}:`.toLowerCase();
  const parts: Record<AccountUse['is'], () => ReturnType<Sql>> = {
    run: () => db`
        SELECT lower(r.sub_account) AS sub_account, 'run' AS is, r.run_id::text AS who,
          CASE WHEN r.state = 'signing' THEN 'starts' WHEN r.state IN ('running', 'unknown') THEN 'trades' ELSE 'ends' END AS stage, s.source = 'trader' AS is_copy
        FROM trade.quant_signal_runs s JOIN trade.quant_live_runs r USING (user_id, run_id)
        WHERE r.venue_id = ${venueId} AND ${one === null ? db`r.user_id = ${person}` : db`lower(r.sub_account) = ${one}`} AND ${mayStillSend(db)}`,
    move: () => db`
        SELECT lower(prepared #>> '{intent,subAccount}') AS sub_account, 'move' AS is, business_key AS who, NULL AS stage, false AS is_copy FROM trade.user_venue_actions
        WHERE kind = 'sub_account_transfer' AND venue_id = ${venueId} AND ${one === null ? db`user_id = ${person}` : db`lower(prepared #>> '{intent,subAccount}') = ${one}`}
          AND signature IS NOT NULL AND (last_outcome ->> 'definite') IS DISTINCT FROM 'true'
        UNION ALL
        SELECT lower(prepared #>> '{account,subAccount}'), 'move', business_key, NULL, false FROM trade.user_venue_actions
        WHERE kind = 'place_order' AND starts_with(business_key, 'run-close:') AND venue_id = ${venueId}
          AND ${one === null ? db`user_id = ${person}` : db`lower(prepared #>> '{account,subAccount}') = ${one}`}
          AND signature IS NOT NULL AND (last_outcome ->> 'definite') IS DISTINCT FROM 'true'`,
    permission: () => db`
        SELECT lower(prepared #>> '{account,subAccount}') AS sub_account, 'permission' AS is, business_key AS who, NULL AS stage, false AS is_copy FROM trade.user_venue_actions
        WHERE kind = 'approve_agent' AND starts_with(business_key, ${PERMISSION_PREFIX}) AND venue_id = ${venueId}
          AND ${one === null ? db`user_id = ${person}` : db`lower(prepared #>> '{account,subAccount}') = ${one}`}
          AND signature IS NOT NULL AND (last_outcome ->> 'definite') IS DISTINCT FROM 'true'`,
    start: () => db`
        SELECT substr(account, length(${there}) + 1) AS sub_account, 'start' AS is, taken_by AS who, NULL AS stage, false AS is_copy FROM trade.quant_account_holds
        WHERE starts_with(account, ${there}) AND ${one === null ? db`user_id = ${person}` : db`account = ${there + one}`}
          AND NOT moves_money AND since >= ${new Date(at.getTime() - GIVEN_FOR_MS)}`,
  };
  const rows = await db`${only.map((is) => parts[is]()).reduce((all, part) => db`${all} UNION ALL ${part}`)}`;
  return UseRow.array()
    .parse(rows)
    .map(({ sub_account: subAccount, is_copy, ...use }) => ({ subAccount, ...use, ...(is_copy && { isCopy: true }) }));
}

/** Money that was signed to or from an account. `at`: when the exchange last said something about it, or when it was signed, by our clock. */
export interface AccountMove {
  readonly key: string;
  readonly nonce: string;
  readonly owner: string;
  readonly signedAt: Date;
  readonly at: Date;
}

const MoveRow = z.object({ key: z.string(), nonce: z.string(), owner: z.string(), signed_at: z.date(), at: z.date() });

/** All that moved money here or still can, whoever asked for it. What an account held before one of them says nothing about now. */
export async function movesOf(db: Db, { venueId, subAccount }: AccountBeside): Promise<readonly AccountMove[]> {
  const rows = await db`
    SELECT business_key AS key, prepared ->> 'nonce' AS nonce, prepared #>> '{account,owner}' AS owner, signed_at,
      GREATEST(signed_at, submitted_at) AS at
    FROM trade.user_venue_actions
    WHERE kind = 'sub_account_transfer' AND venue_id = ${venueId} AND lower(prepared #>> '{intent,subAccount}') = ${subAccount.toLowerCase()}
      AND signature IS NOT NULL AND NOT coalesce(last_outcome @> '{"definite":true,"accepted":false}'::jsonb, false)`;
  return MoveRow.array()
    .parse(rows)
    .map(({ signed_at: signedAt, ...move }) => ({ ...move, signedAt }));
}

export const accountName = ({ venueId, subAccount }: AccountBeside): string => `${venueId}:${subAccount}`.toLowerCase();

/** Whoever takes an account, or stores a signature for a move of its money, does so one after the other. */
export async function aloneWith(tx: TransactionSql, account: AccountBeside): Promise<void> {
  await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`trade.signal_run:${accountName(account)}`}, 0))`;
}

interface Signing {
  readonly userId: string;
  readonly businessKey: string;
  readonly prepared: PreparedVenueAction;
  readonly createdAt: Date;
}

/**
 * Everything that is signed for a run or for what it left, by the beginning of its key. `runs`: only while no other run has the account, or is being
 * given it. `trades`: that, and the run itself isn't over. `gets`: money for a run, only while it waits for that and nothing else is on its way there.
 * `nobodys`: money home, only while the account is nobody's. `closes`: an order that closes what is left, only while no run has the account and no
 * other such order is on its way. Money that is on its way, there or home, holds it back by nothing: a way out is never shut.
 */
export const OF_A_RUN = {
  [FUND_PREFIX]: { only: 'gets', runOf: (key: string) => key.split(':').at(-2) },
  'algo:deploy:': { only: 'trades', runOf: (key: string) => /:([^:]+):approve(?::\d+)?$/.exec(key)?.[1] },
  'algo:order:': { only: 'runs', runOf: (key: string) => key.split(':')[2] },
  'algo:liquidate:': { only: 'runs', runOf: (key: string) => key.split(':')[2] },
  'algo:stop:': { only: 'runs', runOf: (key: string) => key.split(':')[2] },
  [HOME_PREFIX]: { only: 'nobodys', runOf: () => undefined },
  [CLOSE_PREFIX]: { only: 'closes', runOf: () => undefined },
} as const satisfies Readonly<
  Record<string, { readonly only: 'gets' | 'trades' | 'runs' | 'nobodys' | 'closes'; readonly runOf: (key: string) => string | undefined }>
>;

type Harmless = string | ((signing: Signing, sentBy: Decision | null) => string | null);
const byHand: Harmless = (_signing, sentBy) => (sentBy === null ? 'its person pressed for just this, or it only closes' : null);
const ELSEWHERE = 'it is about the main account, and no run has that one';
/**
 * Everything else that can be signed, and why it does a run no harm on the account it has. Null: it could, so it isn't signed there. A new kind has to be
 * written down here before it can be sent at all.
 */
export const HARMLESS: Readonly<Record<VenueIntentKind, Harmless>> = {
  place_order: byHand,
  place_orders: byHand,
  amend_order: byHand,
  replace_order: byHand,
  move_trigger: byHand,
  cancel_order: 'it takes back one order by its own name',
  cancel_orders: 'it takes back orders by their own names',
  schedule_cancel: byHand,
  update_leverage: byHand,
  update_isolated_margin: byHand,
  set_position_mode: byHand,
  // The exchange puts a permission in the place of the one with the same name.
  approve_agent: ({ prepared: { intent } }) =>
    intent.kind === 'approve_agent' && intent.agentName !== STRATEGY_AGENT ? 'it stands beside the one of a run, under another name' : null,
  revoke_agent: 'its person takes a permission away, and the run notices',
  // From its signature on it counts for the others as a move that is on its way.
  sub_account_transfer: byHand,
  move_position: byHand,
  create_sub_account: ELSEWHERE,
  approve_builder_fee: ELSEWHERE,
  claim_rewards: ELSEWHERE,
  set_referrer: ELSEWHERE,
  withdraw: ELSEWHERE,
  usd_send: ELSEWHERE,
  market_margin_transfer: ELSEWHERE,
  spot_perps_transfer: ELSEWHERE,
  set_account_mode: ELSEWHERE,
  vault_transfer: ELSEWHERE,
  staking_transfer: ELSEWHERE,
  staking_delegate: ELSEWHERE,
  borrow: ELSEWHERE,
  repay: ELSEWHERE,
};

/**
 * The account of an idea or of a copied trader is its own for as long as that trades. What it may hold and lose is counted from its own money, and an
 * order, a stop that is taken back or money that comes or goes by hand would make that sum wrong between two looks. The way out is one step: it is
 * stopped. An idea's account is its person's from that moment on, also while we are slow to close what it held. A copy's is once it has closed that:
 * how much it may hold is reckoned from this money alone (`copy-money.ts`). What takes a permission away stays open, and so does the exchange itself.
 * Money may still come to an idea or go until it trades: that ends the start, and all of it can come home.
 */
const LEFT_TO_WHAT_TRADES: ReadonlySet<VenueIntentKind> = new Set([
  'place_order',
  'place_orders',
  'amend_order',
  'replace_order',
  'move_trigger',
  'cancel_order',
  'cancel_orders',
  'schedule_cancel',
  'update_leverage',
  'update_isolated_margin',
  'set_position_mode',
  'sub_account_transfer',
  'move_position',
]);
export const COPY_HAS_IT =
  'a copied trader trades with this account, so nothing was sent. Stop the copy, and all of it is yours to trade or to take out again';
export const IDEA_HAS_IT =
  'an idea trades with this account, so nothing was sent. Stop the idea, and all of it is yours to trade or to take out at once';
/** Until it trades money may still come or go, and whatever they laid there before can be taken back: the start itself says that it wants none of it. */
const TAKES_BACK: ReadonlySet<VenueIntentKind> = new Set(['cancel_order', 'cancel_orders']);
const UNTIL_IT_TRADES: ReadonlySet<VenueIntentKind> = new Set(['sub_account_transfer', ...TAKES_BACK]);
export const START_HAS_IT =
  'something that trades by itself is being started with this account just now, so nothing was sent. Take that start back, or ask again in a moment';
/**
 * A copied trader keeps its account until nothing of it is open or on its way: what it closes is counted from what it opened. Nothing else that sends by
 * itself gets in either.
 */
const keepsOut = ({ is, stage, isCopy }: AccountUse, { kind, isByHand }: { kind: VenueIntentKind; isByHand: boolean }): boolean => {
  if (isCopy) return stage !== 'starts' || !TAKES_BACK.has(kind);
  if (!isByHand) return false;
  return stage === 'trades' || (!UNTIL_IT_TRADES.has(kind) && (is === 'start' || stage === 'starts'));
};
async function assertNothingTradesOn(
  tx: TransactionSql,
  account: AccountBeside,
  { at, ...asked }: { readonly kind: VenueIntentKind; readonly isByHand: boolean; readonly at: Date },
): Promise<void> {
  const one = (await usesOf(tx, { ...account, only: ['run', 'start'] }, at)).find((use) => keepsOut(use, asked));
  if (one) throw new AccountInUse(one, one.is === 'start' ? START_HAS_IT : one.isCopy ? COPY_HAS_IT : IDEA_HAS_IT);
}

/**
 * Whether what was signed before may go out once more: an answer can be lost, and by then something else can have the account. What belongs to a run,
 * and money, had the account from its signature on, so nothing else has it now. For everything else the same rule counts as before it was signed.
 * Whoever sends has said so before this is asked (`sending_until`), and a start asks for that after it took the account (`isTradedByHand`). So one of
 * the two always sees the other.
 */
export async function mayGoAgain(
  tx: TransactionSql,
  { businessKey, prepared: { intent, venueId, account: from } }: Pick<Signing, 'businessKey' | 'prepared'>,
  { at, isByHand }: { readonly at: Date; readonly isByHand: boolean },
): Promise<boolean> {
  const subAccount = 'subAccount' in intent ? intent.subAccount : from.subAccount;
  const { kind } = intent;
  if (subAccount === null || kind === 'sub_account_transfer' || !LEFT_TO_WHAT_TRADES.has(kind)) return true;
  if (Object.keys(OF_A_RUN).some((prefix) => businessKey.startsWith(prefix))) return true;
  const account = { venueId, subAccount };
  await aloneWith(tx, account);
  // Something else that trades by itself got no account at all that is in use, and may only take back what it laid there.
  const isAnother = !isByHand && !TAKES_BACK.has(kind);
  return !(await usesOf(tx, { ...account, only: ['run', 'start'] }, at)).some((use) => isAnother || keepsOut(use, { kind, isByHand }));
}

/** Bytes that were handed to the exchange are there or lost after this long. Its own clock and ours can lie as far apart. */
const ARRIVES_WITHIN_MS = 2 * 60_000;
const CLOCKS_APART_MS = 60_000;

/**
 * Whether somebody signed for something on an account that can still open or lay an order there, and nobody knows yet what became of it: until the time
 * after which the exchange refuses it, and where it names none, for a while after it was last sent. From the moment a start stands nothing like that is
 * signed or sent again (`mayGoAgain`), so whoever asks after that and then looks at the exchange sees all there is.
 */
export async function isTradedByHand(
  db: Db,
  { userId, venueId, subAccount }: AccountBeside & { readonly userId: string },
  at: Date,
): Promise<boolean> {
  const rows = await db`
    SELECT 1 FROM trade.user_venue_actions
    WHERE user_id = ${userId} AND signature IS NOT NULL
      AND ((prepared ->> 'signedExpiryMs')::numeric > ${at.getTime() - CLOCKS_APART_MS}
        OR GREATEST(signed_at, submitted_at, sending_until) > ${new Date(at.getTime() - ARRIVES_WITHIN_MS)})
      AND kind IN ('place_order', 'place_orders', 'amend_order', 'replace_order', 'move_trigger', 'move_position') AND venue_id = ${venueId}
      AND lower(coalesce(prepared #>> '{intent,subAccount}', prepared #>> '{account,subAccount}')) = ${subAccount.toLowerCase()}
      AND (last_outcome ->> 'definite') IS DISTINCT FROM 'true' LIMIT 1`;
  return rows.length > 0;
}

const sameAccount = (one: string, other: string): boolean => one.toLowerCase() === other.toLowerCase();

/**
 * The last question before anything is signed for an account beside the main one: asked in the step that stores the signature, so that of two that want
 * the same account only one goes out. Whatever is signed for a run goes to its own account and to no other run's; whatever else is signed passes only by
 * its reason in `HARMLESS`. What nobody wrote down isn't signed.
 */
export async function assertMayTouch(
  tx: TransactionSql,
  signing: Signing,
  { at, sentBy, movesSeen }: { readonly at: Date; readonly sentBy: Decision | null; readonly movesSeen: number | null },
): Promise<void> {
  const { businessKey: key, prepared } = signing;
  const { intent, venueId, account: from } = prepared;
  const subAccount = 'subAccount' in intent ? intent.subAccount : from.subAccount;
  if (subAccount === null) return;
  const ofRun = Object.entries(OF_A_RUN).find(([prefix]) => key.startsWith(prefix))?.[1] ?? null;
  const account = { venueId, subAccount };
  if (ofRun === null && LEFT_TO_WHAT_TRADES.has(intent.kind)) {
    await aloneWith(tx, account);
    // What signs by itself is held back below, and beside an idea it may take back what it laid itself.
    await assertNothingTradesOn(tx, account, { kind: intent.kind, isByHand: sentBy === null, at });
  }
  const reason = HARMLESS[intent.kind];
  if (ofRun === null && (typeof reason === 'string' ? reason : (reason?.(signing, sentBy) ?? null)) !== null) return;
  await aloneWith(tx, account);
  const uses = (await usesOf(tx, account, at)).filter(({ is, who }) => is !== 'permission' && !(is === 'move' && who === key));
  const run = ofRun?.runOf(key) ?? null;
  const isOwn = ({ is, who }: AccountUse) => run !== null && ((is === 'run' && who === run) || (is === 'start' && who === `start:${run}`));
  const others = uses.filter((use) => !isOwn(use));
  const only = ofRun?.only ?? null;
  const mayStand = (use: AccountUse) => (only === 'closes' ? movesMoney(use) : only !== 'nobodys' && only !== 'gets' && use.is === 'move');
  const other = others.find((use) => !mayStand(use));
  if (other) throw new AccountInUse(other);
  if ((only === 'nobodys' || only === 'closes') && (await isPassedBy(tx, signing, account)))
    throw new AccountInUse(
      null,
      'something else was signed for that account since this was made ready, so nothing was sent. Ask for it again',
    );
  if (run === null || (only !== 'gets' && only !== 'trades')) return;
  // Whoever ends a run changes this row. So either the end stands here already and nothing is signed, or it waits until the signature is stored, and
  // whoever looks at the ended run finds it (`startsLeft`).
  const [its] = StandRow.array().parse(
    await tx`
      SELECT r.state, r.sub_account, coalesce(s.wants_flat, false) AS wants_flat, r.stopped_at, s.run_id IS NOT NULL AS trades_on_signals
      FROM trade.quant_live_runs r LEFT JOIN trade.quant_signal_runs s USING (user_id, run_id)
      WHERE r.user_id = ${signing.userId} AND r.run_id::text = ${run} FOR SHARE OF r`,
  );
  if (!its) return;
  const isThere = only === 'gets' ? its.state === 'signing' : mayGetPermission(its, signing.createdAt);
  if (!isThere || !sameAccount(its.sub_account, subAccount)) throw new AccountInUse(null);
  // A run of saved orders has its account by other means.
  if (!its.trades_on_signals) return;
  if (only === 'trades' && RENEWS.test(key)) return;
  const newer = await movedSince(tx, signing, { account, movesSeen });
  if (newer) throw new AccountInUse({ subAccount, is: 'move', who: newer, stage: null });
}

const RENEWS = /:approve:\d+$/;

/**
 * Money that was signed for there after its person was told what lies there, so what they sign now stands on figures that are gone. `movesSeen`: how
 * many moves those figures count. Without that number: whatever was signed since this was made ready, but for the run's own money.
 */
async function movedSince(
  tx: TransactionSql,
  { businessKey, createdAt }: Signing,
  { account, movesSeen }: { readonly account: AccountBeside; readonly movesSeen: number | null },
): Promise<string | null> {
  const moves = await movesOf(tx, account);
  const newest = moves.reduce<AccountMove | null>((last, one) => (last && last.signedAt > one.signedAt ? last : one), null);
  if (movesSeen !== null) return moves.length === movesSeen ? null : (newest?.key ?? businessKey);
  return moves.find(({ key, signedAt }) => signedAt > createdAt && !key.startsWith(FUND_PREFIX))?.key ?? null;
}

/** It was made ready for what lay there then. Since that, another close or another move home was signed, so it could do the same a second time. */
async function isPassedBy(
  tx: TransactionSql,
  { businessKey, createdAt }: Signing,
  { venueId, subAccount }: AccountBeside,
): Promise<boolean> {
  const rows = await tx`
    SELECT 1 FROM trade.user_venue_actions
    WHERE venue_id = ${venueId} AND business_key <> ${businessKey} AND signed_at > ${createdAt}
      AND (starts_with(business_key, ${CLOSE_PREFIX}) OR starts_with(business_key, ${HOME_PREFIX}))
      AND lower(coalesce(prepared #>> '{intent,subAccount}', prepared #>> '{account,subAccount}')) = ${subAccount.toLowerCase()}
    LIMIT 1`;
  return rows.length > 0;
}

const StandRow = z.object({
  state: z.string(),
  sub_account: z.string(),
  wants_flat: z.boolean(),
  stopped_at: z.date().nullable(),
  trades_on_signals: z.boolean(),
});
const CAN_TRADE: ReadonlySet<string> = new Set(['signing', 'running', 'unknown']);
/** One that was stopped gets no permission, but for one that was asked for after that, to close what its person told it to close. */
const mayGetPermission = (its: z.output<typeof StandRow>, askedAt: Date): boolean =>
  CAN_TRADE.has(its.state) || (its.state === 'stopped' && its.wants_flat && its.stopped_at !== null && askedAt > its.stopped_at);
