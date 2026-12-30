import type { Sql, TransactionSql } from 'postgres';
import { z } from 'zod';
import type { PreparedVenueAction } from '@intafaced/venue-contracts';

type Db = Sql | TransactionSql;

/** The keys of the two moves that the service itself asks somebody to sign: money for a run, and its money home. */
export const FUND_PREFIX = 'algo:fund:';
export const HOME_PREFIX = 'own:move:back:';
/** An order of theirs that closes what a run left open. It can still arrive for a while, so it has its account like a move. */
export const CLOSE_PREFIX = 'run-close:';
/** The permissions of strategies. All of them have one name, so a new one takes the place of whichever stands on the account. */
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
}

/** Whoever asked for the account doesn't get it. */
export class AccountInUse extends Error {
  constructor(readonly by: AccountUse | null) {
    super(
      by === null
        ? 'the run that this money is for is over, so nothing was sent'
        : `the account belongs to a ${by.is} right now, so nothing was sent`,
    );
    this.name = 'AccountInUse';
  }
}

const UseRow = z.object({ sub_account: z.string(), is: z.enum(['run', 'move', 'permission', 'start']), who: z.string() });

/** Of a run `s` with its record `r`: it trades, waits for a signature, or has something left to close or to hear about. */
export const mayStillSend = (db: Db) => db`(r.state IN ('signing', 'running', 'unknown') OR s.wants_flat OR EXISTS (
  SELECT 1 FROM trade.quant_live_run_orders o WHERE o.user_id = s.user_id AND o.run_id = s.run_id AND o.settled_at IS NULL))`;

/**
 * The one place that says whether an account may be given to a run, get money, or be emptied: only while nothing in this list is somebody else's.
 * It reads what really stands. A move that was signed and has no definite answer owns its account, whoever asks and whatever became of its run, and
 * nothing but that answer frees it (`UserVenueDoor.answerOfMove`). So a move that was signed needs no note of its own that somebody could delete.
 */
export async function usesOf(
  db: Db,
  where: { readonly venueId: string } & ({ readonly subAccount: string } | { readonly userId: string }),
  at: Date,
): Promise<readonly AccountUse[]> {
  const { venueId } = where;
  const [one, person] = 'subAccount' in where ? [where.subAccount.toLowerCase(), null] : [null, where.userId];
  const there = `${venueId}:`.toLowerCase();
  const rows = await db`
        SELECT lower(r.sub_account) AS sub_account, 'run' AS is, r.run_id::text AS who
        FROM trade.quant_signal_runs s JOIN trade.quant_live_runs r USING (user_id, run_id)
        WHERE r.venue_id = ${venueId} AND ${one === null ? db`r.user_id = ${person}` : db`lower(r.sub_account) = ${one}`} AND ${mayStillSend(db)}
        UNION ALL
        SELECT lower(prepared #>> '{intent,subAccount}'), 'move', business_key FROM trade.user_venue_actions
        WHERE kind = 'sub_account_transfer' AND venue_id = ${venueId} AND ${one === null ? db`user_id = ${person}` : db`lower(prepared #>> '{intent,subAccount}') = ${one}`}
          AND signature IS NOT NULL AND (last_outcome ->> 'definite') IS DISTINCT FROM 'true'
        UNION ALL
        SELECT lower(prepared #>> '{account,subAccount}'), 'move', business_key FROM trade.user_venue_actions
        WHERE kind = 'place_order' AND starts_with(business_key, 'run-close:') AND venue_id = ${venueId}
          AND ${one === null ? db`user_id = ${person}` : db`lower(prepared #>> '{account,subAccount}') = ${one}`}
          AND signature IS NOT NULL AND (last_outcome ->> 'definite') IS DISTINCT FROM 'true'
        UNION ALL
        SELECT lower(prepared #>> '{account,subAccount}'), 'permission', business_key FROM trade.user_venue_actions
        WHERE kind = 'approve_agent' AND starts_with(business_key, ${PERMISSION_PREFIX}) AND venue_id = ${venueId}
          AND ${one === null ? db`user_id = ${person}` : db`lower(prepared #>> '{account,subAccount}') = ${one}`}
          AND signature IS NOT NULL AND (last_outcome ->> 'definite') IS DISTINCT FROM 'true'
        UNION ALL
        SELECT substr(account, length(${there}) + 1), 'start', taken_by FROM trade.quant_account_holds
        WHERE starts_with(account, ${there}) AND ${one === null ? db`user_id = ${person}` : db`account = ${there + one}`}
          AND NOT moves_money AND since >= ${new Date(at.getTime() - GIVEN_FOR_MS)}`;
  return UseRow.array()
    .parse(rows)
    .map(({ sub_account: subAccount, is, who }) => ({ subAccount, is, who }));
}

export const accountName = ({ venueId, subAccount }: AccountBeside): string => `${venueId}:${subAccount}`.toLowerCase();

/** Whoever takes an account, or stores a signature for a move of its money, does so one after the other. */
export async function aloneWith(tx: TransactionSql, account: AccountBeside): Promise<void> {
  await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`trade.signal_run:${accountName(account)}`}, 0))`;
}

/**
 * The last question before a move is signed for: asked in the step that stores its signature, so that of two that want the same account only one
 * goes out. Money for a run goes to its own account while it waits for that, money home leaves an account that is nobody's, and what a run left open
 * there is closed under the same rule. What somebody moves by
 * hand is theirs to decide, and counts for the others from its signature on.
 */
export async function assertMayMove(
  tx: TransactionSql,
  {
    businessKey: key,
    prepared: { intent, venueId, account: from },
  }: { readonly businessKey: string; readonly prepared: PreparedVenueAction },
  at: Date,
): Promise<void> {
  const subAccount = key.startsWith(CLOSE_PREFIX) ? from.subAccount : intent.kind === 'sub_account_transfer' ? intent.subAccount : null;
  if (subAccount === null) return;
  const isFund = key.startsWith(FUND_PREFIX);
  if (!isFund && !key.startsWith(HOME_PREFIX) && !key.startsWith(CLOSE_PREFIX)) return;
  // algo:fund:<strategy>:<run>:<n>
  const ofRun = isFund ? (key.split(':').at(-2) ?? '') : null;
  // A run of saved orders has its account by other means.
  if (ofRun !== null && (await tx`SELECT run_id FROM trade.quant_signal_runs WHERE run_id::text = ${ofRun}`).length === 0) return;
  const account = { venueId, subAccount };
  await aloneWith(tx, account);
  const uses = (await usesOf(tx, account, at)).filter(({ is, who }) => is !== 'permission' && !(is === 'move' && who === key));
  const other = uses.find(({ is, who }) => !(is === 'run' && who === ofRun));
  if (other) throw new AccountInUse(other);
  if (ofRun !== null && uses.length === 0) throw new AccountInUse(null);
}
