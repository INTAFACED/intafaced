import type { Sql } from 'postgres';
import { parseAmount, type Amount } from '@intafaced/ledger-client';
import type { RecipePoster } from '@intafaced/ledger-client/post-recipe';
import { createJobHost, type JobHost } from '../futures/job-host.js';
import {
  runOptionsExerciseJob,
  type OptionsExerciseJobResult,
  type OptionsExerciseMarket,
  type OptionsExercisePosition,
} from './options-exercise.js';
import type { OptionStyle, OptionType } from './options-policy.js';
import type { MarketKind } from './types.js';

export { optionsAssignmentIdFor, optionsExerciseIdFor, optionsExpiryIdFor, runOptionsExerciseJob } from './options-exercise.js';

export interface OptionsExerciseMarkets {
  listExpiredOptions(now: Date): Promise<readonly OptionsExerciseMarket[]>;
}

export interface OptionsExercisePositions {
  listOpenForMarket(marketId: string): Promise<readonly OptionsExercisePosition[]>;
}

export interface OptionsExerciseJobsConfig {
  enabled: boolean;
  intervalMs: number;
  settlementAssetLaw: string | null | undefined;
  settlementFixing: string | null | undefined;
}

export interface OptionsExerciseJobsDeps {
  sql: Sql;
  ledger: RecipePoster;
  config: OptionsExerciseJobsConfig;
  now?: () => Date;
  onError?: (name: string, err: unknown) => void;
  ownerSettlementPriceFor?: (marketId: string) => string | null | undefined | Promise<string | null | undefined>;
  settlementAssetFor?: (marketId: string) => string | null | undefined | Promise<string | null | undefined>;
  lastTradePrice?: string | null;
  markPrice?: string | null;
  exercise?: {
    markets?: OptionsExerciseMarkets;
    positions?: OptionsExercisePositions;
  };
  setIntervalFn?: typeof setInterval;
  clearIntervalFn?: typeof clearInterval;
}

export interface OptionsExerciseJobsHandle {
  host: JobHost;
  stop(): void;
}

function parseStrike(raw: string | null): Amount | null {
  if (raw == null || raw.trim().length === 0) return null;
  try {
    return parseAmount(raw);
  } catch {
    return null;
  }
}

function sqlOptionsExerciseMarketLoader(sql: Sql): OptionsExerciseMarkets {
  return {
    async listExpiredOptions(now) {
      const rows = await sql<
        {
          id: string;
          kind: MarketKind;
          option_type: OptionType | null;
          option_style: OptionStyle | null;
          option_strike: string | null;
          option_expiry_at: Date | null;
        }[]
      >`
        SELECT id, kind, option_type, option_style, option_strike, option_expiry_at
        FROM trade.markets
        WHERE kind = 'options'
          AND option_expiry_at IS NOT NULL
          AND option_expiry_at <= ${now}
        ORDER BY option_expiry_at ASC, id ASC
      `;
      return rows.map((row): OptionsExerciseMarket => ({
        marketId: row.id,
        kind: row.kind,
        optionType: row.option_type,
        optionStyle: row.option_style,
        strike: parseStrike(row.option_strike),
        expiryAt: row.option_expiry_at,
      }));
    },
  };
}

function sqlOptionsExercisePositionLoader(sql: Sql): OptionsExercisePositions {
  return {
    async listOpenForMarket(marketId) {
      const rows = await sql<
        {
          id: string;
          user_id: string;
          side: 'long' | 'short';
          size: string;
        }[]
      >`
        SELECT p.id, p.user_id, p.side, p.size
        FROM trade.positions p
        WHERE p.status = 'open' AND p.market_id = ${marketId}
        ORDER BY p.opened_at ASC, p.id ASC
      `;
      return rows.map((row): OptionsExercisePosition => ({
        positionId: row.id,
        userId: row.user_id,
        side: row.side,
        size: parseAmount(row.size),
      }));
    },
  };
}

async function resolveNamed(
  source: ((marketId: string) => string | null | undefined | Promise<string | null | undefined>) | undefined,
  marketId: string,
): Promise<string> {
  if (source == null) return '';
  const raw = await source(marketId);
  return (raw ?? '').trim();
}

async function runOptionsExerciseScan(input: {
  readonly now: Date;
  readonly settlementAssetLawConfigured: string | null | undefined;
  readonly settlementFixingConfigured: string | null | undefined;
  readonly ownerSettlementPriceFor?: (marketId: string) => string | null | undefined | Promise<string | null | undefined>;
  readonly settlementAssetFor?: (marketId: string) => string | null | undefined | Promise<string | null | undefined>;
  readonly lastTradePrice?: string | null;
  readonly markPrice?: string | null;
  readonly markets: OptionsExerciseMarkets;
  readonly positions: OptionsExercisePositions;
  readonly ledger: RecipePoster;
}): Promise<readonly OptionsExerciseJobResult[]> {
  void input.lastTradePrice;
  void input.markPrice;
  const law = (input.settlementAssetLawConfigured ?? '').trim();
  const fixing = (input.settlementFixingConfigured ?? '').trim();
  const markets = await input.markets.listExpiredOptions(input.now);
  const results: OptionsExerciseJobResult[] = [];
  for (const market of markets) {
    const ownerSettlementPrice =
      law.length === 0 || fixing.length === 0 ? '' : await resolveNamed(input.ownerSettlementPriceFor, market.marketId);
    const settlementAsset = law.length === 0 ? '' : await resolveNamed(input.settlementAssetFor, market.marketId);
    const positions = await input.positions.listOpenForMarket(market.marketId);
    results.push(
      await runOptionsExerciseJob({
        kind: market.kind,
        optionType: market.optionType,
        optionStyle: market.optionStyle,
        strike: market.strike,
        expiryAt: market.expiryAt,
        now: input.now,
        settlementAssetLawConfigured: law,
        settlementFixingConfigured: fixing,
        ownerSettlementPrice,
        settlementAsset,
        lastTradePrice: input.lastTradePrice,
        markPrice: input.markPrice,
        positions,
        ledger: input.ledger,
      }),
    );
  }
  return results;
}

export function startOptionsExerciseJobs(deps: OptionsExerciseJobsDeps): OptionsExerciseJobsHandle {
  const host = createJobHost({
    onError: deps.onError,
    setIntervalFn: deps.setIntervalFn,
    clearIntervalFn: deps.clearIntervalFn,
  });

  if (!deps.config.enabled) {
    return { host, stop: () => host.stopAll() };
  }

  const markets = deps.exercise?.markets ?? sqlOptionsExerciseMarketLoader(deps.sql);
  const positions = deps.exercise?.positions ?? sqlOptionsExercisePositionLoader(deps.sql);

  const tick = async () => {
    await runOptionsExerciseScan({
      now: deps.now ? deps.now() : new Date(),
      settlementAssetLawConfigured: deps.config.settlementAssetLaw ?? '',
      settlementFixingConfigured: deps.config.settlementFixing ?? '',
      ownerSettlementPriceFor: deps.ownerSettlementPriceFor,
      settlementAssetFor: deps.settlementAssetFor,
      lastTradePrice: deps.lastTradePrice ?? null,
      markPrice: deps.markPrice ?? null,
      markets,
      positions,
      ledger: deps.ledger,
    });
  };

  host.every('options.exercise', deps.config.intervalMs, tick);
  host.every('options.assignment', deps.config.intervalMs, tick);
  host.every('options.expiry', deps.config.intervalMs, tick);

  return { host, stop: () => host.stopAll() };
}
