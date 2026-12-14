import type { Sql } from 'postgres';
import { MatchingNoBookError, MatchingUnavailableError, type EngineDepth } from './matching-client.js';

export async function probeEngineSequence(
  depth: (marketId: string) => Promise<Pick<EngineDepth, 'sequence'>>,
  marketId: string,
): Promise<number | null> {
  let reply: Pick<EngineDepth, 'sequence'>;
  try {
    reply = await depth(marketId);
  } catch (err) {
    if (err instanceof MatchingNoBookError) return null;
    throw err;
  }
  const sequence: unknown = (reply as { sequence?: unknown } | null | undefined)?.sequence;
  if (typeof sequence !== 'number' || !Number.isSafeInteger(sequence) || sequence < 0) {
    throw new MatchingUnavailableError('matching depth did not report a valid sequence counter');
  }
  return sequence;
}

export function judgeEngineSequence(
  recordedSequence: number | undefined,
  engineSequence: number | null,
): 'unjudged' | 'healthy' | 'regression' {
  if (recordedSequence === undefined) return 'unjudged';
  if (!Number.isSafeInteger(recordedSequence) || recordedSequence < 0) {
    throw new MatchingUnavailableError('stored fill sequence cannot be compared safely');
  }
  if (engineSequence !== null && (!Number.isSafeInteger(engineSequence) || engineSequence < 0)) {
    throw new MatchingUnavailableError('matching depth did not report a valid sequence counter');
  }
  if (engineSequence === null || engineSequence < recordedSequence) return 'regression';
  return 'healthy';
}

export interface SequenceRegression {
  readonly marketId: string;
  readonly symbol: string;
  readonly engineSequence: number | null;
  readonly recordedSequence: number;
}

export interface SequenceUnavailable {
  readonly marketId: string;
  readonly symbol: string;
  readonly reason: string;
}

export interface SequenceGuardResult {
  readonly checked: number;
  readonly regressions: readonly SequenceRegression[];
  readonly unjudged: number;
  readonly unavailable: readonly SequenceUnavailable[];
}

export interface SequenceGuardDeps {
  readonly sql: Sql;
  readonly markets: () => Promise<ReadonlyArray<{ id: string; symbol: string }>>;
  readonly engineSequence: (marketId: string) => Promise<number | null>;
}

export async function checkEngineSequences(deps: SequenceGuardDeps): Promise<SequenceGuardResult> {
  const markets = await deps.markets();
  if (markets.length === 0) return { checked: 0, regressions: [], unjudged: 0, unavailable: [] };

  const rows = await deps.sql<Array<{ market_id: string; max_sequence: string | null }>>`
    SELECT market_id, MAX(sequence)::text AS max_sequence
      FROM trade.fills
     GROUP BY market_id
  `;
  const recorded = new Map(rows.map((r) => [r.market_id, Number(r.max_sequence)]));

  const regressions: SequenceRegression[] = [];
  const unavailable: SequenceUnavailable[] = [];
  let checked = 0;
  let unjudged = 0;

  for (const market of markets) {
    const recordedSequence = recorded.get(market.id);
    if (recordedSequence === undefined) {
      unjudged += 1;
      continue;
    }

    let engineSequence: number | null;
    let verdict: ReturnType<typeof judgeEngineSequence>;
    try {
      engineSequence = await deps.engineSequence(market.id);
      verdict = judgeEngineSequence(recordedSequence, engineSequence);
    } catch (err) {
      const reason =
        err instanceof MatchingUnavailableError && err.upstreamDetail
          ? `${err.message}: ${err.upstreamDetail}`
          : err instanceof Error
            ? err.message
            : String(err);
      unavailable.push({ marketId: market.id, symbol: market.symbol, reason });
      continue;
    }
    checked += 1;
    if (verdict === 'regression') {
      regressions.push({ marketId: market.id, symbol: market.symbol, engineSequence, recordedSequence });
    }
  }

  return { checked, regressions, unjudged, unavailable };
}

export function describeRegressions(regressions: readonly SequenceRegression[]): string {
  const detail = regressions
    .map((r) =>
      r.engineSequence === null
        ? `${r.symbol} (engine book missing, settled ${r.recordedSequence})`
        : `${r.symbol} (engine ${r.engineSequence} < settled ${r.recordedSequence})`,
    )
    .join(', ');
  return (
    `the matching engine's sequence counter is BEHIND what this service has already settled: ${detail}. ` +
    `Its journal has been lost or replaced while trade.fills was kept, so it will re-issue sequences that already ` +
    `identify settled trades — and fillIdFor(market, sequence) is the ledger's idempotency key. ` +
    `Restore the engine's journal volume, or replay it, before serving traffic.`
  );
}

export function describeUnavailable(unavailable: readonly SequenceUnavailable[]): string {
  const detail = unavailable.map((u) => u.symbol).join(', ');
  return `the matching engine's sequence counter could not be read (unreachable or malformed reply) for: ${detail}. Readiness is unknown until matching answers.`;
}
