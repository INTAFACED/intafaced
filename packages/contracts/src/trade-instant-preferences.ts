import { z } from 'zod';

export const TRADE_INSTANT_NAMESPACE = 'trade.instant' as const;

export const TRADE_INSTANT_AGREEMENT = 'instant-placement-v1' as const;

/** One-click trading on perpetuals: a setting of its own, so who switched spot's on hasn't switched this one on. */
export const PERP_ONE_CLICK_NAMESPACE = 'trade.instant.perpetual' as const;

/** What the person agreed to. A sentence that promises something else, or another largest order, needs a new one. */
export const PERP_ONE_CLICK_AGREEMENT = 'perpetual-one-click-v1' as const;

/** The largest perpetuals order one press sends, on its full value in the market's quote asset. The owner sets it. */
export const PERP_ONE_CLICK_MAX_QUOTE = '10000';

const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const instant = z
  .string()
  .regex(ISO_INSTANT, 'ISO instant')
  .refine((value) => new Date(value).toISOString() === value, 'a real instant');

const valueAgreedTo = <const A extends string>(agreement: A) =>
  z.union([
    z.object({ on: z.literal(true), agreement: z.literal(agreement), agreedAt: instant }).strict(),
    z.object({ on: z.literal(false), agreement: z.null(), agreedAt: z.null() }).strict(),
  ]);

export const tradeInstantValueSchema = valueAgreedTo(TRADE_INSTANT_AGREEMENT);
export type TradeInstantValue = z.infer<typeof tradeInstantValueSchema>;

export const perpOneClickValueSchema = valueAgreedTo(PERP_ONE_CLICK_AGREEMENT);
export type PerpOneClickValue = z.infer<typeof perpOneClickValueSchema>;

export const TRADE_INSTANT_OFF = { on: false, agreement: null, agreedAt: null } as const satisfies TradeInstantValue & PerpOneClickValue;

export const tradeInstantPreferenceSchema = z
  .object({ namespace: z.literal(TRADE_INSTANT_NAMESPACE), version: z.number().int(), value: tradeInstantValueSchema.nullable() })
  .strict();
export type TradeInstantPreference = z.infer<typeof tradeInstantPreferenceSchema>;

export const perpOneClickPreferenceSchema = z
  .object({ namespace: z.literal(PERP_ONE_CLICK_NAMESPACE), version: z.number().int(), value: perpOneClickValueSchema.nullable() })
  .strict();
export type PerpOneClickPreference = z.infer<typeof perpOneClickPreferenceSchema>;

type EitherValue = TradeInstantValue | PerpOneClickValue;
const writeName = (userId: string, ifVersion: number, value: EitherValue): string =>
  `${userId.toLowerCase()}:${ifVersion}:${value.on ? `on:${value.agreedAt}` : 'off'}`;

export const tradeInstantRequestId = (userId: string, ifVersion: number, value: EitherValue): string =>
  `trade-instant:${writeName(userId, ifVersion, value)}`;

/** The service remembers a person's writes by this name in every setting at once, so each setting has a name of its own. */
export const perpOneClickRequestId = (userId: string, ifVersion: number, value: EitherValue): string =>
  `trade-instant-perpetual:${writeName(userId, ifVersion, value)}`;
