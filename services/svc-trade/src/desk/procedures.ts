import { TRPCError } from '@intafaced/contracts/trpc';
import { AuthError } from '@intafaced/auth';
import { LedgerError } from '@intafaced/ledger-client';

const LEDGER_BAD_REQUEST: Partial<Record<string, true>> = { 'ledger.insufficient_funds': true };
import type { TradeService } from '../spot/trade-service.js';
import { TradeError } from '../spot/types.js';
import { deskTrpcError } from './errors.js';
import {
  TRADE_OPTIONS_CATALOGUE,
  TRADE_OPTIONS_PAPER_ACCOUNT,
  TRADE_OPTIONS_PAPER_POSITIONS,
} from '@intafaced/contracts/trade-options-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { tradeRefusal } from '../record-refusal.js';

async function asTrpc<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    const desk = deskTrpcError(err);
    if (desk) throw desk;
    if (err instanceof AuthError) {
      throw new TRPCError({ code: 'FORBIDDEN', message: err.message, cause: err });
    }
    if (
      err instanceof TradeError &&
      (err.code === 'trade.market_not_found' || err.code === 'trade.order_not_found' || err.code === 'trade.algo_not_found')
    ) {
      throw new TRPCError({ code: 'NOT_FOUND', message: err.message, cause: err });
    }
    if (err instanceof TradeError && err.code === 'trade.paper_options_balance_unset') {
      throw new TRPCError({ code: 'PRECONDITION_FAILED', message: err.message, cause: err });
    }
    if (err instanceof TradeError || (err instanceof LedgerError && LEDGER_BAD_REQUEST[err.code])) {
      throw new TRPCError({ code: 'BAD_REQUEST', message: err.message, cause: err });
    }
    throw err;
  }
}

export function optionsDeskProcedures(trade: TradeService) {
  return {
    catalogue: mountRecord(
      TRADE_OPTIONS_CATALOGUE,
      ({ ctx, input }) => asTrpc(() => trade.optionsCatalogue(ctx.principal, input)),
      tradeRefusal,
    ),

    paperAccount: mountRecord(
      TRADE_OPTIONS_PAPER_ACCOUNT,
      ({ ctx }) => asTrpc(() => trade.paperOptionsAccount(ctx.principal)),
      tradeRefusal,
    ),
    paperPositions: mountRecord(
      TRADE_OPTIONS_PAPER_POSITIONS,
      ({ ctx }) => asTrpc(() => trade.paperOptionsPositions(ctx.principal)),
      tradeRefusal,
    ),
  };
}
