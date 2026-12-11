import { router, TRPCError } from '@intafaced/contracts/trpc';
import { mountRecord, type RefusalOf } from '@intafaced/contracts/procedure-mount';
import { hasScope } from '@intafaced/auth';
import { TRPCError as Refused, type ServiceCheck } from '@intafaced/contracts/trpc';
import { TRADE_JOURNAL_CLOSED_TRADES, TRADE_JOURNAL_COACH, TRADE_JOURNAL_REPLAY } from '@intafaced/contracts/trade-journal-procedures';
import { JournalCoachError, type JournalCoach } from './journal-coach.js';
import { journalRefusal, readTradeJournal, TradeJournalError, type TradeJournalDeps } from './trade-journal.js';
import { readTradeReplay, TradeReplayError } from './trade-replay.js';
import { UserVenueDoorError } from './user-venue-door.js';
import { venueChecks } from './venue-trade-clear.js';

const STATUS: Record<TradeJournalError['code'], TRPCError['code']> = {
  'trade.journal_unavailable': 'SERVICE_UNAVAILABLE',
  'trade.journal_request_invalid': 'BAD_REQUEST',
  'trade.journal_wallet_not_own': 'FORBIDDEN',
};

const journalCoachClear: ServiceCheck = async (ctx) => {
  await venueChecks.venueTradeClear(ctx);
  if (!hasScope(ctx.principal.scopes, 'agents:execute')) throw new Refused({ code: 'FORBIDDEN', message: 'agents.execute_scope_unset' });
};

const refusalOf: RefusalOf = (err) => {
  if (err instanceof JournalCoachError)
    return { code: err.code, error: new TRPCError({ code: 'SERVICE_UNAVAILABLE', message: err.message, cause: err }) };
  if (err instanceof TradeReplayError)
    return { code: err.code, error: new TRPCError({ code: 'NOT_FOUND', message: err.message, cause: err }) };
  if (err instanceof UserVenueDoorError && err.code === 'trade.venue_sub_account_not_own')
    return { code: err.code, error: new TRPCError({ code: 'FORBIDDEN', message: err.message, cause: err }) };
  const e =
    err instanceof UserVenueDoorError && err.status < 500
      ? new TradeJournalError(err.message, 'trade.journal_request_invalid')
      : journalRefusal(err);
  return e ? { code: e.code, error: new TRPCError({ code: STATUS[e.code], message: e.message, cause: e }) } : undefined;
};

export function tradeJournalRouter(deps: TradeJournalDeps | null | undefined, coach?: JournalCoach | null) {
  return router({
    closedTrades: mountRecord(
      TRADE_JOURNAL_CLOSED_TRADES,
      ({ ctx, input }) => {
        if (!deps)
          throw new TradeJournalError(
            'The trade journal reads your own venue account, and no venue is connected',
            'trade.journal_unavailable',
          );
        return readTradeJournal(deps, input, ctx.principal.userId);
      },
      { refusalOf, checks: venueChecks },
    ),
    replay: mountRecord(
      TRADE_JOURNAL_REPLAY,
      ({ ctx, input }) => {
        if (!deps)
          throw new TradeJournalError(
            'The trade journal reads your own venue account, and no venue is connected',
            'trade.journal_unavailable',
          );
        return readTradeReplay(deps, input, ctx.principal.userId);
      },
      { refusalOf, checks: venueChecks },
    ),
    coach: mountRecord(
      TRADE_JOURNAL_COACH,
      ({ ctx, input }) => {
        if (!coach) throw new JournalCoachError('The Coach reads your own venue account, and no venue is connected');
        return coach.ask(ctx.principal, input);
      },
      { refusalOf, checks: { journalCoachClear } },
    ),
  });
}
