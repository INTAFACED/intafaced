import { parseAmount } from '@intafaced/money-math';
import { z } from 'zod';
import { UnreadableError } from '../errors.js';

/** What the venue sends, checked before anything is stored. Amounts stay the strings they came as until they are counted. */
const decimal = z.string().refine((text) => {
  try {
    parseAmount(text);
    return true;
  } catch {
    return false;
  }
}, 'not an exact decimal');
/** A trade is of something, at a price. A row that says otherwise cannot be read, and is not a trade. */
const positive = decimal.refine((text) => parseAmount(text) > 0n, 'not above zero');
const time = z.number().int().positive();

const fill = z.object({
  coin: z.string().min(1),
  px: positive,
  sz: positive,
  side: z.enum(['B', 'A']),
  time,
  startPosition: decimal,
  dir: z.string(),
  closedPnl: decimal,
  hash: z.string(),
  crossed: z.boolean(),
  fee: decimal,
  builderFee: decimal.optional(),
  tid: z.number().int(),
  oid: z.number().int(),
  feeToken: z.string(),
  liquidation: z.object({ liquidatedUser: z.string().optional() }).nullish(),
});
export type VenueFill = z.infer<typeof fill> & { twapId?: number | null };

const funding = z.object({
  time,
  delta: z.object({
    type: z.literal('funding'),
    coin: z.string().min(1),
    usdc: decimal,
    szi: decimal,
    fundingRate: decimal,
    nSamples: z.number().int().nullish(),
  }),
});
export type VenueFunding = z.infer<typeof funding>;

const ledgerUpdate = z.object({ time, hash: z.string(), delta: z.looseObject({ type: z.string() }) });
export type VenueLedgerUpdate = z.infer<typeof ledgerUpdate>;

const perpState = z.object({
  time,
  marginSummary: z.object({ accountValue: decimal, totalRawUsd: decimal }),
  assetPositions: z.array(
    z.object({ position: z.object({ coin: z.string(), szi: decimal, positionValue: decimal, unrealizedPnl: decimal }) }),
  ),
});
export type VenuePerpState = z.infer<typeof perpState>;

const history = z.array(z.tuple([time, decimal]));

function reader<T extends z.ZodTypeAny>(what: string, schema: T) {
  return (value: unknown): z.output<T> => {
    const parsed = schema.safeParse(value);
    if (parsed.success) return parsed.data;
    const issue = parsed.error.issues[0];
    throw new UnreadableError(`${what}: ${issue?.path.join('.') ?? ''} ${issue?.message ?? 'not understood'}`);
  };
}

export const readFills = reader('trades', z.array(fill));
const readSlices = reader('TWAP trades', z.array(z.object({ fill, twapId: z.number().int() })));
export const readTwapFills = (value: unknown): VenueFill[] => readSlices(value).map((slice) => ({ ...slice.fill, twapId: slice.twapId }));
export const readFunding = reader('funding', z.array(funding));
export const readLedger = reader('transfers', z.array(ledgerUpdate));
export const readPerpState = reader('account state', perpState);
export const readWebData = reader(
  'account snapshot',
  z.object({
    serverTime: time,
    cumLedger: decimal.optional(),
    clearinghouseState: perpState,
    spotState: z.object({ balances: z.array(z.object({ coin: z.string(), total: decimal })) }).nullish(),
  }),
);
export const readPortfolio = reader(
  'value history',
  z.array(z.tuple([z.string(), z.object({ accountValueHistory: history, pnlHistory: history, vlm: decimal })])),
);
const rates = { cross: decimal, add: decimal, spotCross: decimal, spotAdd: decimal };
export const readFees = reader(
  'daily volume',
  z.object({
    dailyUserVlm: z.array(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), userCross: decimal, userAdd: decimal })),
    feeSchedule: z.object({
      ...rates,
      referralDiscount: decimal,
      tiers: z.object({ vip: z.array(z.object({ ...rates, ntlCutoff: decimal })) }),
    }),
    activeStakingDiscount: z.object({ discount: decimal }).nullish(),
  }),
);
export const readSpotMeta = reader(
  'spot markets',
  z.object({
    tokens: z.array(z.object({ name: z.string(), index: z.number().int(), szDecimals: z.number().int(), weiDecimals: z.number().int() })),
    universe: z.array(z.object({ name: z.string(), index: z.number().int(), tokens: z.tuple([z.number().int(), z.number().int()]) })),
  }),
);
export const readPerpMetas = reader(
  'perp markets',
  z.array(
    z.object({
      universe: z.array(
        z.object({
          name: z.string(),
          szDecimals: z.number().int(),
          growthMode: z.string().optional(),
          deployerFeeScale: decimal.optional(),
          lastFeeScaleChangeTime: z.string().optional(),
        }),
      ),
      collateralToken: z.number().int(),
    }),
  ),
);
export const readOrders = reader(
  'TWAP orders',
  z.array(
    z.object({
      time: z.number().int(),
      // Orders of 2024 have no number, and neither have their pieces.
      twapId: z.number().int().optional(),
      state: z.object({ coin: z.string(), side: z.enum(['B', 'A']), executedSz: decimal, executedNtl: decimal, timestamp: time }),
      status: z.object({ status: z.string() }),
    }),
  ),
);
export const readStakes = reader(
  'history of staking',
  z.array(
    z.object({
      time,
      delta: z.looseObject({
        cDeposit: z.object({ amount: positive }).optional(),
        withdrawal: z.object({ amount: positive, phase: z.string() }).optional(),
      }),
    }),
  ),
);
export const readStatus = reader('clock', z.object({ time }));
export const readRates = reader('funding rates', z.array(z.object({ time, fundingRate: decimal })));
export const readCandles = reader('day prices', z.array(z.object({ t: z.number().int(), l: decimal, h: decimal, c: decimal })));
export const readDexs = reader('perp venues', z.array(z.object({ name: z.string() }).nullable()));
