import { z } from 'zod';

export const TRADE_INSTANT_NAMESPACE = 'trade.instant' as const;

export const TRADE_INSTANT_AGREEMENT = 'instant-placement-v1' as const;

const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const instant = z
  .string()
  .regex(ISO_INSTANT, 'ISO instant')
  .refine((value) => new Date(value).toISOString() === value, 'a real instant');

export const tradeInstantValueSchema = z.union([
  z.object({ on: z.literal(true), agreement: z.literal(TRADE_INSTANT_AGREEMENT), agreedAt: instant }).strict(),
  z.object({ on: z.literal(false), agreement: z.null(), agreedAt: z.null() }).strict(),
]);
export type TradeInstantValue = z.infer<typeof tradeInstantValueSchema>;

export const TRADE_INSTANT_OFF: TradeInstantValue = { on: false, agreement: null, agreedAt: null };

export const tradeInstantPreferenceSchema = z
  .object({ namespace: z.literal(TRADE_INSTANT_NAMESPACE), version: z.number().int(), value: tradeInstantValueSchema.nullable() })
  .strict();
export type TradeInstantPreference = z.infer<typeof tradeInstantPreferenceSchema>;

export function tradeInstantRequestId(userId: string, ifVersion: number, value: TradeInstantValue): string {
  return `trade-instant:${userId.toLowerCase()}:${ifVersion}:${value.on ? `on:${value.agreedAt}` : 'off'}`;
}
