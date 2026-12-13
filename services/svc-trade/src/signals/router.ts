import { z } from 'zod';
import { AuthError } from '@intafaced/auth';
import { JurisdictionError, router, scopedProcedure, TRPCError } from '@intafaced/contracts/trpc';
import { TradeError } from '../spot/types.js';
import { answerKeys } from '../answer-keys.js';
import { SignalError, type SignalDesk, type SignalWebhookView } from './signal-desk.js';
import { signalWebhookCreatedAnswer, signalWebhooksAnswer } from '@intafaced/contracts/trade-call-schemas';
import { TRADE_SIGNALS_WEBHOOKS_CREATE, TRADE_SIGNALS_WEBHOOKS_LIST } from '@intafaced/contracts/trade-signals-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { tradeRefusal } from '../record-refusal.js';

function signalTrpcError(error: unknown): unknown {
  if (error instanceof TRPCError) return error;
  if (error instanceof SignalError) {
    const code =
      error.status === 404
        ? 'NOT_FOUND'
        : error.status === 412
          ? 'PRECONDITION_FAILED'
          : error.status === 401
            ? 'UNAUTHORIZED'
            : 'BAD_REQUEST';
    return new TRPCError({ code, message: error.message, cause: error });
  }
  if (error instanceof AuthError || error instanceof JurisdictionError)
    return new TRPCError({ code: 'FORBIDDEN', message: error.message, cause: error });
  if (error instanceof TradeError) return new TRPCError({ code: 'BAD_REQUEST', message: error.message, cause: error });
  return error;
}

answerKeys<SignalWebhookView[]>()(signalWebhooksAnswer);

answerKeys<Awaited<ReturnType<SignalDesk['create']>>>()(signalWebhookCreatedAnswer);

const inlineSchema1 = z.object({ webhookId: z.string().min(1).max(64) }).strict();

export function signalsRouter(desk?: SignalDesk) {
  async function call<T>(fn: (desk: SignalDesk) => Promise<T>): Promise<T> {
    try {
      if (!desk) throw new SignalError('Chart alert webhooks are not available', 'trade.signal_unavailable', 503);
      return await fn(desk);
    } catch (error) {
      throw signalTrpcError(error);
    }
  }
  return router({
    webhooks: router({
      create: mountRecord(
        TRADE_SIGNALS_WEBHOOKS_CREATE,
        ({ ctx, input }) => call((d) => d.create(ctx.principal, input, ctx.region)),
        tradeRefusal,
      ),
      list: mountRecord(TRADE_SIGNALS_WEBHOOKS_LIST, ({ ctx }) => call((d) => d.list(ctx.principal)), tradeRefusal),
    }),
    intents: scopedProcedure('trade:read', { module: 'trade' })
      .input(inlineSchema1)
      .query(({ ctx, input }) => call((d) => d.intents(ctx.principal, input.webhookId))),
  });
}
