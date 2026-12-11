import type { Position } from '@intafaced/exchange-contract/schemas';
import { compare, dec, signOf, str, ZERO } from '../../../../data/decimal';
import { fmtAmount, MINUS, PLUS } from '../../../../data/format';
import { healthOf, isLive, liquidationDistancePct, stateOf, type Health, type PositionState } from './model';
import type { BlockReason } from '../buy/write-lock';
import type { WriteOutcome } from './write';

export type ActionKey = 'add' | 'reduce' | 'leverage' | 'protect' | 'stop' | 'riskStop' | 'reverse' | 'close';
export type GateReason = 'planeOff' | 'noId' | 'notLive' | 'writerLocked' | 'liquidating' | 'stale';

export interface RowModel {
  id: string;
  symbol: string;
  side: Position['side'];
  state: PositionState;
  closingReason: string | null;
  contracts: string;
  entry: string;
  mark: string | null;
  pnl: string | null;
  pnlPct: string | null;
  margin: string | null;
  health: Health;
  liquidationPrice: string | null;
  distancePct: string | null;
  leverage: string | null;
}

export function rowOf(position: Position): RowModel {
  return {
    id: position.id ?? `${position.symbol}:${position.timestamp}:${position.side}`,
    symbol: position.symbol,
    side: position.side,
    state: stateOf(position),
    closingReason: position.closingReason ?? null,
    contracts: position.contracts,
    entry: position.entryPrice,
    mark: position.markPrice,
    pnl: position.unrealizedPnl,
    pnlPct: position.percentage,
    margin: position.collateral,
    health: healthOf(position),
    liquidationPrice: position.liquidationPrice,
    distancePct: liquidationDistancePct(position),
    leverage: position.leverage,
  };
}

export function signedAmount(value: string | null, places: number): string | null {
  const sign = signOf(value);
  if (sign === null) return null;
  const text = fmtAmount(value, { places });
  return sign === 1 && !text.startsWith(PLUS) && !text.startsWith(MINUS) ? `${PLUS}${text}` : text;
}

export function settleOf(symbol: string): string | null {
  const [pair, settle] = symbol.split(':');
  const quote = pair?.split('/')[1];
  return settle || quote || null;
}

export function freeFor(symbol: string, balances: Readonly<Record<string, { free: string }>> | null): string | null {
  const settle = settleOf(symbol);
  return settle && balances ? (balances[settle]?.free ?? null) : null;
}

export function barWidth(health: Health): string | null {
  const pct = dec(health.marginRatioPct);
  if (pct === null) return null;
  const whole = pct / 10n ** 18n;
  return `${whole >= 100n ? 100n : whole < 0n ? 0n : whole}%`;
}

export interface GateInput {
  position: Position;
  planeOff: boolean;
  writerLocked: boolean;
  liquidating: boolean;
  stale: boolean;
}

export function gateActions(input: GateInput): Record<ActionKey, GateReason | null> {
  const { position, planeOff, writerLocked, liquidating, stale } = input;
  const closing = stateOf(position) === 'closing';
  const base: GateReason | null = planeOff
    ? 'planeOff'
    : position.id === null
      ? 'noId'
      : !isLive(position)
        ? 'notLive'
        : writerLocked
          ? 'writerLocked'
          : null;
  const needsMark: GateReason | null = base ?? (liquidating ? 'liquidating' : !closing && stale ? 'stale' : null);
  return {
    add: base,
    reduce: needsMark,
    leverage: needsMark,
    protect: needsMark,
    stop: needsMark,
    riskStop: needsMark,
    reverse: needsMark,
    close: base ?? (liquidating ? 'liquidating' : stale && !closing ? 'stale' : null),
  };
}

export function pickNonce(prev: { key: string; nonce: string } | null, key: string, fresh: () => string): { key: string; nonce: string } {
  return prev && prev.key === key ? prev : { key, nonce: fresh() };
}

export type CloseSizeProblem = 'empty' | 'notPositive' | 'overPosition';

export function closeSizeProblem(value: string, contracts: string): CloseSizeProblem | null {
  if (value.trim() === '') return 'empty';
  const v = dec(value);
  if (v === null || v <= 0n) return 'notPositive';
  const held = dec(contracts);
  if (held !== null && v > held) return 'overPosition';
  return null;
}

export function closeShare(contracts: string, pct: number): string | null {
  const held = dec(contracts);
  if (held === null || held <= 0n || !Number.isInteger(pct) || pct <= 0 || pct > 100) return null;
  return str((held * BigInt(pct)) / 100n);
}

export type AmountProblem = 'empty' | 'notPositive' | 'overFree' | 'overCap';

export function amountProblem(value: string, opts: { free?: string | null; cap?: string | null }): AmountProblem | null {
  const v = dec(value);
  if (v === null) return 'empty';
  if (compare(v, ZERO) <= 0) return 'notPositive';
  const free = dec(opts.free);
  if (free !== null && compare(v, free) > 0) return 'overFree';
  const cap = dec(opts.cap);
  if (cap !== null && compare(v, cap) > 0) return 'overCap';
  return null;
}

export type CloseResult =
  | { kind: 'waiting' }
  | { kind: 'sending' }
  | { kind: 'done' }
  | { kind: 'refused'; title: string; body: string; code: string | null }
  | { kind: 'uncertain' }
  | { kind: 'blocked'; reason: BlockReason }
  | { kind: 'skipped' };

export interface CloseAllState {
  order: string[];
  results: Record<string, CloseResult>;
}

export type CloseAllEvent =
  | { type: 'sending'; id: string }
  | { type: 'result'; id: string; result: CloseResult }
  | { type: 'stop' };

export function startCloseAll(ids: readonly string[]): CloseAllState {
  return { order: [...ids], results: Object.fromEntries(ids.map((id) => [id, { kind: 'waiting' } as CloseResult])) };
}

export function closeAllReduce(state: CloseAllState, event: CloseAllEvent): CloseAllState {
  switch (event.type) {
    case 'sending':
      return { ...state, results: { ...state.results, [event.id]: { kind: 'sending' } } };
    case 'result':
      return { ...state, results: { ...state.results, [event.id]: event.result } };
    case 'stop': {
      const results = { ...state.results };
      for (const id of state.order) if (results[id]?.kind === 'waiting') results[id] = { kind: 'skipped' };
      return { ...state, results };
    }
  }
}

export function resultOf(outcome: WriteOutcome): CloseResult {
  switch (outcome.kind) {
    case 'done':
      return { kind: 'done' };
    case 'refused':
      return { kind: 'refused', title: outcome.refusal.title, body: outcome.refusal.body, code: outcome.refusal.code };
    case 'uncertain':
      return { kind: 'uncertain' };
    case 'blocked':
      return { kind: 'blocked', reason: outcome.reason };
  }
}

export function hasUnresolved(state: CloseAllState): boolean {
  return state.order.some((id) => state.results[id]?.kind === 'uncertain' || state.results[id]?.kind === 'sending');
}

export function remainingIds(state: CloseAllState): string[] {
  return state.order.filter((id) => {
    const kind = state.results[id]?.kind;
    return kind === 'waiting' || kind === 'skipped' || kind === 'blocked';
  });
}

export function stopsRun(result: CloseResult): boolean {
  return result.kind === 'uncertain' || result.kind === 'blocked';
}

export function tally(state: CloseAllState): { done: number; refused: number; unknown: number; total: number } {
  let done = 0;
  let refused = 0;
  let unknown = 0;
  for (const id of state.order) {
    const kind = state.results[id]?.kind;
    if (kind === 'done') done += 1;
    else if (kind === 'refused') refused += 1;
    else if (kind === 'uncertain') unknown += 1;
  }
  return { done, refused, unknown, total: state.order.length };
}

export function riskStopProblem(level: string, ratioNowPct: string | null): 'empty' | 'invalid' | 'reached' | null {
  const typed = level.trim();
  if (typed === '') return 'empty';
  if (!/^\d+(\.\d{1,16})?$/.test(typed)) return 'invalid';
  const value = dec(typed);
  if (value === null || value <= 0n || value >= dec('100')!) return 'invalid';
  const now = ratioNowPct === null ? null : dec(ratioNowPct);
  if (now !== null && value <= now) return 'reached';
  return null;
}
