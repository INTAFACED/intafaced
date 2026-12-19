import { z } from 'zod';
import { tradeCopy as copy } from './copy';
import { positive } from './listing';
import { parseAmount } from '../../shared/money';

export const isStopType = (type: string): type is 'stop_limit' | 'stop' => type === 'stop_limit' || type === 'stop';

export const draftSchema = z
  .object({
    symbol: z.string().min(3),
    side: z.enum(['buy', 'sell']),
    type: z.enum(['market', 'limit', 'stop_limit', 'stop']),
    amount: positive,
    price: positive.optional(),
    stopPrice: positive.optional(),
    timeInForce: z.enum(['GTC', 'IOC', 'FOK', 'PO', 'GTD']),
    postOnly: z.boolean(),
    expireAt: z.string().datetime().optional(),
    clientOrderId: z.string().min(1).max(64),
    stpMode: z.literal('cancel_maker').optional(),
    tag: z.string().min(1).max(16).optional(),
    feeCurrency: z.string().min(1).max(32).optional(),
    exit: z
      .object({ kind: z.enum(['oco', 'bracket']), takeProfit: positive, stopLoss: positive, stopLossLimit: positive.optional() })
      .optional(),
    close: positive.optional(),
    lead: z.boolean().optional(),
  })
  .superRefine((draft, ctx) => {
    if (draft.exit) {
      const { kind, takeProfit, stopLoss, stopLossLimit } = draft.exit;
      const bad = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: ['exit', path], message });
      const buyOco = kind === 'oco' && draft.side === 'buy';
      if (kind === 'oco' && (draft.type !== 'limit' || draft.timeInForce !== 'GTC' || draft.postOnly))
        bad('kind', copy.t('enterALimitPrice'));
      if (buyOco) {
        if (stopLossLimit === undefined) bad('stopLossLimit', copy.t('enterALimitPrice'));
        else {
          if (parseAmount(takeProfit) >= parseAmount(stopLoss) || parseAmount(stopLossLimit) < parseAmount(stopLoss))
            bad('takeProfit', copy.t('enterALimitPrice'));
          if (draft.price !== undefined && parseAmount(draft.price) !== parseAmount(stopLossLimit))
            bad('price', copy.t('enterALimitPrice'));
        }
      } else {
        if (parseAmount(takeProfit) <= parseAmount(stopLoss)) bad('takeProfit', copy.t('enterALimitPrice'));
        if (stopLossLimit !== undefined) bad('stopLossLimit', copy.t('enterALimitPrice'));
        if (kind === 'oco' && draft.price !== undefined && parseAmount(draft.price) !== parseAmount(takeProfit))
          bad('price', copy.t('enterALimitPrice'));
      }
      if (kind === 'bracket' && (draft.side !== 'buy' || isStopType(draft.type) || draft.postOnly || draft.timeInForce === 'PO'))
        bad('kind', copy.t('enterALimitPrice'));
    }
    if (draft.close !== undefined) {
      const ok =
        !draft.exit &&
        draft.side === 'buy' &&
        draft.type === 'limit' &&
        !draft.postOnly &&
        ['GTC', 'IOC', 'FOK'].includes(draft.timeInForce) &&
        draft.price !== undefined &&
        parseAmount(draft.close) > parseAmount(draft.price);
      if (!ok) ctx.addIssue({ code: 'custom', path: ['close'], message: copy.t('enterALimitPrice') });
    }
    if (isStopType(draft.type) && !draft.stopPrice)
      ctx.addIssue({ code: 'custom', path: ['stopPrice'], message: copy.t('enterALimitPrice') });
    if (!isStopType(draft.type) && draft.stopPrice !== undefined)
      ctx.addIssue({ code: 'custom', path: ['stopPrice'], message: copy.t('enterALimitPrice') });
    if (draft.type !== 'market' && draft.type !== 'stop' && !draft.price)
      ctx.addIssue({ code: 'custom', path: ['price'], message: copy.t('enterALimitPrice') });
    if ((draft.type === 'market' || draft.type === 'stop') && draft.price !== undefined)
      ctx.addIssue({ code: 'custom', path: ['price'], message: copy.t('aMarketOrderCannotCarryALimitPrice') });
    if (draft.timeInForce === 'GTD' && (draft.type !== 'limit' || !draft.expireAt || draft.exit))
      ctx.addIssue({ code: 'custom', path: ['expireAt'], message: copy.t('aGoodTillDateLimitOrderNeedsAnExpiry') });
    if (draft.timeInForce !== 'GTD' && draft.expireAt !== undefined)
      ctx.addIssue({ code: 'custom', path: ['expireAt'], message: copy.t('aGoodTillDateLimitOrderNeedsAnExpiry') });
    if (draft.postOnly && (draft.type === 'market' || !['GTC', 'PO'].includes(draft.timeInForce)))
      ctx.addIssue({ code: 'custom', path: ['postOnly'], message: copy.t('postOnlyRequiresALimitOrderWithGtc') });
  });
export type Draft = z.infer<typeof draftSchema>;

export function previewBody(
  draft: Draft,
): Omit<Draft, 'exit' | 'stpMode' | 'tag' | 'close' | 'feeCurrency' | 'lead'> & { exit?: Record<string, string> } {
  const { exit, stpMode: _stpMode, tag: _tag, close: _close, feeCurrency: _feeCurrency, lead: _lead, ...order } = draft;
  if (!exit) return order;
  const { kind, takeProfit, stopLoss, stopLossLimit } = exit;
  return {
    ...order,
    exit: { kind: kind === 'bracket' ? 'bracket_exit' : 'oco', takeProfit, stopLoss, ...(stopLossLimit ? { stopLossLimit } : {}) },
  };
}

export function placeBody(draft: Draft): Record<string, unknown> {
  const { exit, close, ...order } = draft;
  if (close !== undefined) return { ...order, oto: true, close: { price: close } };
  if (!exit) return order;
  const legs = {
    takeProfit: { stopPrice: exit.takeProfit },
    stopLoss: { stopPrice: exit.stopLoss, ...(exit.stopLossLimit ? { price: exit.stopLossLimit } : {}) },
  };
  return exit.kind === 'oco' ? { ...order, oco: true, ...legs } : { ...order, bracket: true, ...legs };
}
