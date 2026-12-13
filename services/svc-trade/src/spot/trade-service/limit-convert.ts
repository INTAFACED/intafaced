import { createHash } from 'node:crypto';
import type { Principal } from '@intafaced/auth';
import {
  formatAmount,
  LedgerError,
  parseAmount,
  POST_IN_FLIGHT_BOUND_SECONDS,
  provesPostNotCommitted,
  refusedWith,
  SCALE,
  type Amount,
} from '@intafaced/ledger-client';
import { postRecipeRequest, type PostRecipeCall } from '@intafaced/ledger-client/post-recipe';
import { TradingControlError } from '../../controls/trading-controls.js';
import { riskPass } from '../../futures/overload.js';
import { checkMaxOrderNotional, resolveAdmissionLimits } from '../../futures/pretrade-limits.js';
import { TradeError, type TradeErrorCode } from '../types.js';
import type { TradeServiceInternal } from '../trade-service.js';
import type { FirmConvertQuote } from '../../convert/quote.js';
import { dbNowText } from './holds.js';
import { offEngineReleaseCall } from './hold-release.js';

export type LimitConvertStatus = 'placing' | 'waiting' | 'triggered' | 'filled' | 'cancelling' | 'cancelled' | 'ended';

export interface LimitConvertWire {
  readonly id: string;
  readonly clientLimitId: string;
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly fromAsset: string;
  readonly toAsset: string;
  readonly amount: string;
  readonly targetRate: string;
  readonly status: LimitConvertStatus;
  readonly quoteId: string | null;
  readonly fillId: string | null;
  readonly paid: string | null;
  readonly received: string | null;
  readonly endCode: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface PlaceLimitConvertInput {
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly amount: Amount;
  readonly targetRate: Amount;
  readonly clientLimitId: string;
}

interface Row {
  id: string;
  user_id: string;
  client_limit_id: string;
  symbol: string;
  market_id: string;
  side: 'buy' | 'sell';
  from_asset: string;
  to_asset: string;
  amount: string;
  target_rate: string;
  status: LimitConvertStatus;
  quote_id: string | null;
  fill_id: string | null;
  paid: string | null;
  received: string | null;
  end_code: string | null;
  created_at: Date;
  updated_at: Date;
}

const LIMIT_CONVERT_LIST_SIZE = 50;

const businessIdOf = (id: string) => `convert-limit:${id}`;

function limitConvertIdFor(userId: string, clientLimitId: string): string {
  const h = createHash('sha256').update(`convert-limit:${userId.toLowerCase()}:${clientLimitId}`).digest('hex');
  const variant = ((parseInt(h.slice(16, 17), 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

const SWEEP_PAGE = 200;

const amountOf = (text: string): Amount => parseAmount(text.includes('.') ? text.replace(/0+$/, '').replace(/\.$/, '') : text);

function present(row: Row): LimitConvertWire {
  const dec = (v: string | null) => (v === null ? null : formatAmount(amountOf(v)));
  return {
    id: row.id,
    clientLimitId: row.client_limit_id,
    symbol: row.symbol,
    side: row.side,
    fromAsset: row.from_asset,
    toAsset: row.to_asset,
    amount: formatAmount(amountOf(row.amount)),
    targetRate: formatAmount(amountOf(row.target_rate)),
    status: row.status,
    quoteId: row.quote_id,
    fillId: row.fill_id,
    paid: dec(row.paid),
    received: dec(row.received),
    endCode: row.end_code,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function rateReached(side: 'buy' | 'sell', target: Amount, inAmount: Amount, outAmount: Amount): boolean {
  if (side === 'buy') return outAmount > 0n && inAmount * SCALE <= target * outAmount;
  return inAmount > 0n && outAmount * SCALE >= target * inAmount;
}

function holdCall(row: Row): PostRecipeCall {
  return { recipe: 'orderHold', input: holdOf(row) };
}

function releaseCall(row: Row): PostRecipeCall {
  return offEngineReleaseCall(holdOf(row));
}

function holdOf(row: Row) {
  return { orderId: row.id, userId: row.user_id, assetId: row.from_asset, amount: formatAmount(amountOf(row.amount)) };
}

function definite(err: unknown): string | null {
  if (err instanceof TradeError) return err.code;
  if (refusedWith(err, ['ledger.insufficient_funds'])) return 'ledger.insufficient_funds';
  if (err instanceof TradingControlError && err.code !== 'authority.unavailable') return err.code;
  return null;
}

function requireSweep(svc: TradeServiceInternal): void {
  if (!svc.convertEnabled) throw new TradeError('convert is disabled by the operator kill-switch', 'trade.convert_disabled');
  if (svc.convertLimitSweepMs === null) {
    throw new TradeError(
      'no sweep watches limit converts (TRADE_CONVERT_LIMIT_SWEEP_INTERVAL_MS is blank), so none can be placed',
      'trade.convert_limit_unset',
    );
  }
}

export async function placeLimitConvert(
  svc: TradeServiceInternal,
  principal: Principal,
  input: PlaceLimitConvertInput,
): Promise<LimitConvertWire> {
  requireSweep(svc);
  const userId = principal.userId;
  const [existing] = await svc.sql<Row[]>`SELECT * FROM trade.convert_limits
    WHERE user_id = ${userId} AND client_limit_id = ${input.clientLimitId}`;
  if (existing) {
    const same =
      existing.symbol === input.symbol &&
      existing.side === input.side &&
      amountOf(existing.amount) === input.amount &&
      amountOf(existing.target_rate) === input.targetRate;
    if (!same) throw new TradeError('this request id already placed a different limit convert', 'trade.convert_limit_conflict');
    return present(existing.status === 'placing' ? await finishPlacing(svc, existing) : existing);
  }
  if (input.amount <= 0n || input.targetRate <= 0n) {
    throw new TradeError('a limit convert needs an amount and a target rate above zero', 'trade.convert_invalid_qty');
  }
  const probe = await svc.buildConvertQuote(
    userId,
    input.side === 'buy'
      ? { symbol: input.symbol, side: 'buy', quoteQty: input.amount }
      : { symbol: input.symbol, side: 'sell', qty: input.amount },
  );
  const resolved = resolveAdmissionLimits();
  if ('refusal' in resolved) throw new TradeError(resolved.refusal.message, resolved.refusal.code as TradeErrorCode);
  const notional = input.side === 'buy' ? input.amount : (input.amount * input.targetRate) / SCALE;
  const refusal = checkMaxOrderNotional({ limits: resolved.limits, quoteAsset: probe.quoteAsset, notional, what: 'limit convert' });
  if (refusal) throw new TradeError(refusal.message, refusal.code as TradeErrorCode);

  const id = limitConvertIdFor(userId, input.clientLimitId);
  await svc.admitAccountOperation(principal, riskPass('strategy.start', 'not_an_order_on_our_book'), businessIdOf(id), {
    kind: 'convert.limit',
    symbol: probe.symbol,
    side: input.side,
    amount: formatAmount(input.amount),
    targetRate: formatAmount(input.targetRate),
    clientLimitId: input.clientLimitId,
  });
  const [row] = await svc.sql<Row[]>`INSERT INTO trade.convert_limits
      (id, user_id, client_limit_id, symbol, market_id, side, from_asset, to_asset, amount, target_rate, status)
    VALUES (${id}, ${userId}, ${input.clientLimitId}, ${probe.symbol}, ${probe.marketId}, ${input.side},
      ${probe.inAsset}, ${probe.outAsset}, ${formatAmount(input.amount)}, ${formatAmount(input.targetRate)}, 'placing')
    ON CONFLICT DO NOTHING
    RETURNING *`;
  if (!row) return placeLimitConvert(svc, principal, input);
  return present(await finishPlacing(svc, row, true));
}

async function finishPlacing(svc: TradeServiceInternal, row: Row, first = false): Promise<Row> {
  const hold = holdCall(row);
  const { request } = postRecipeRequest(hold);
  if (first) {
    try {
      await svc.ledger.postRecipe(hold);
    } catch (err) {
      if (provesPostNotCommitted(err)) await endPlacing(svc, row, err instanceof LedgerError ? err.code : 'ledger.refused');
      throw err;
    }
  } else {
    const readStartedAt = await dbNowText(svc.sql);
    if ((await svc.ledger.getTxByKey(request.idempotencyKey)) == null) {
      if (!readStartedAt) return row;
      const [ended] = await svc.sql<
        Row[]
      >`UPDATE trade.convert_limits SET status = 'ended', end_code = 'trade.convert_limit_hold_not_booked',
          updated_at = now()
        WHERE id = ${row.id} AND status = 'placing'
          AND updated_at < ${readStartedAt}::timestamptz - make_interval(secs => ${POST_IN_FLIGHT_BOUND_SECONDS}) RETURNING *`;
      return ended ?? row;
    }
  }
  const [waiting] = await svc.sql<Row[]>`UPDATE trade.convert_limits SET status = 'waiting', updated_at = now()
    WHERE id = ${row.id} AND status = 'placing' RETURNING *`;
  return waiting ?? (await load(svc, row.id));
}

async function endPlacing(svc: TradeServiceInternal, row: Row, code: string): Promise<void> {
  await svc.sql`UPDATE trade.convert_limits SET status = 'ended', end_code = ${code}, updated_at = now()
    WHERE id = ${row.id} AND status = 'placing'`;
}

async function load(svc: TradeServiceInternal, id: string): Promise<Row> {
  const [row] = await svc.sql<Row[]>`SELECT * FROM trade.convert_limits WHERE id = ${id}`;
  if (!row) throw new TradeError('limit convert not found', 'trade.convert_limit_not_found');
  return row;
}

export async function listLimitConverts(svc: TradeServiceInternal, principal: Principal): Promise<LimitConvertWire[]> {
  const live = await svc.sql<Row[]>`SELECT * FROM trade.convert_limits WHERE user_id = ${principal.userId}
    AND status IN ('placing', 'waiting', 'triggered', 'cancelling') ORDER BY created_at DESC, id DESC`;
  const ended = await svc.sql<Row[]>`SELECT * FROM trade.convert_limits WHERE user_id = ${principal.userId}
    AND status IN ('filled', 'cancelled', 'ended') ORDER BY created_at DESC, id DESC LIMIT ${LIMIT_CONVERT_LIST_SIZE}`;
  return [...live, ...ended]
    .sort((a, b) => b.created_at.getTime() - a.created_at.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
    .map(present);
}

export async function cancelLimitConvert(svc: TradeServiceInternal, principal: Principal, id: string): Promise<LimitConvertWire> {
  const row = await load(svc, id);
  if (row.user_id !== principal.userId) throw new TradeError('limit convert not found', 'trade.convert_limit_not_found');
  if (row.status === 'cancelled') return present(row);
  if (row.status !== 'waiting' && row.status !== 'cancelling') {
    throw new TradeError(`this limit convert is ${row.status} and can no longer be cancelled`, 'trade.convert_limit_not_waiting');
  }
  const [claimed] = await svc.sql<Row[]>`UPDATE trade.convert_limits SET status = 'cancelling', updated_at = now()
    WHERE id = ${id} AND status IN ('waiting', 'cancelling') RETURNING *`;
  if (!claimed) return cancelLimitConvert(svc, principal, id);
  return present(await finishCancel(svc, claimed));
}

async function finishCancel(svc: TradeServiceInternal, row: Row): Promise<Row> {
  await svc.ledger.postRecipe(releaseCall(row));
  const [done] = await svc.sql<Row[]>`UPDATE trade.convert_limits SET status = 'cancelled', updated_at = now()
    WHERE id = ${row.id} AND status = 'cancelling' RETURNING *`;
  return done ?? (await load(svc, row.id));
}

export interface LimitSweepResult {
  readonly examined: number;
  readonly filled: number;
  readonly ended: number;
  readonly failed: number;
}

export async function sweepLimitConverts(
  svc: TradeServiceInternal,
  opts: { onFailed?: (id: string, err: unknown) => void } = {},
): Promise<LimitSweepResult> {
  if (!svc.convertEnabled || svc.convertLimitSweepMs === null) return { examined: 0, filled: 0, ended: 0, failed: 0 };
  let filled = 0;
  let ended = 0;
  let failed = 0;
  let examined = 0;
  let after: { createdAt: Date; id: string } | null = null;
  for (;;) {
    const cursor: { createdAt: Date; id: string } | null = after;
    const rows: Row[] = cursor
      ? await svc.sql<Row[]>`SELECT * FROM trade.convert_limits
          WHERE status IN ('placing', 'waiting', 'triggered', 'cancelling') AND (created_at, id) > (${cursor.createdAt}, ${cursor.id})
          ORDER BY created_at, id LIMIT ${SWEEP_PAGE}`
      : await svc.sql<Row[]>`SELECT * FROM trade.convert_limits
          WHERE status IN ('placing', 'waiting', 'triggered', 'cancelling') ORDER BY created_at, id LIMIT ${SWEEP_PAGE}`;
    if (rows.length === 0) break;
    examined += rows.length;
    const last = rows[rows.length - 1]!;
    after = { createdAt: last.created_at, id: last.id };
    for (const row of rows) {
      try {
        let current = row;
        if (current.status === 'placing') current = await finishPlacing(svc, current);
        if (current.status === 'cancelling') {
          await finishCancel(svc, current);
          continue;
        }
        if (current.status === 'waiting') {
          const claimed = await tryTrigger(svc, current);
          if (!claimed) continue;
          current = claimed;
        }
        if (current.status === 'triggered') {
          const done = await settleTriggered(svc, current);
          if (done.status === 'filled') filled += 1;
          else if (done.status === 'ended') ended += 1;
        }
      } catch (err) {
        failed += 1;
        opts.onFailed?.(row.id, err);
      }
    }
    if (rows.length < SWEEP_PAGE) break;
  }
  return { examined, filled, ended, failed };
}

async function tryTrigger(svc: TradeServiceInternal, row: Row): Promise<Row | null> {
  let quote: FirmConvertQuote;
  try {
    quote = await svc.buildConvertQuote(
      row.user_id,
      row.side === 'buy'
        ? { symbol: row.symbol, side: 'buy', quoteQty: amountOf(row.amount) }
        : { symbol: row.symbol, side: 'sell', qty: amountOf(row.amount) },
    );
  } catch (err) {
    if (err instanceof TradeError) return null;
    throw err;
  }
  if (!rateReached(row.side, amountOf(row.target_rate), quote.inAmount, quote.outAmount)) return null;
  await svc.convertStore.saveOpen(quote);
  const [claimed] = await svc.sql<Row[]>`UPDATE trade.convert_limits SET status = 'triggered', quote_id = ${quote.quoteId},
      updated_at = now()
    WHERE id = ${row.id} AND status = 'waiting' RETURNING *`;
  return claimed ?? null;
}

async function settleTriggered(svc: TradeServiceInternal, row: Row): Promise<Row> {
  await svc.ledger.postRecipe(releaseCall(row));
  const quoteId = row.quote_id as string;
  try {
    const fill = await svc.convertExecuteFor(row.user_id, { quoteId }, (businessId, payload) => admitChild(svc, row, businessId, payload));
    const [done] = await svc.sql<Row[]>`UPDATE trade.convert_limits SET status = 'filled', fill_id = ${fill.fillId},
        paid = ${fill.inAmount}, received = ${fill.outAmount}, updated_at = now()
      WHERE id = ${row.id} AND status = 'triggered' RETURNING *`;
    return done ?? (await load(svc, row.id));
  } catch (err) {
    const code = definite(err);
    if (code === null) throw err;
    const [over] = await svc.sql<Row[]>`UPDATE trade.convert_limits SET status = 'ended', end_code = ${code}, updated_at = now()
      WHERE id = ${row.id} AND status = 'triggered' RETURNING *`;
    return over ?? (await load(svc, row.id));
  }
}

async function admitChild(svc: TradeServiceInternal, row: Row, businessId: string, payload: unknown): Promise<unknown> {
  if (!svc.accountAdmission) throw new TradingControlError('authority.unavailable');
  const parentBusinessId = businessIdOf(row.id);
  const parent = await svc.accountAdmission.original(row.user_id, parentBusinessId);
  if (!parent?.admission || !parent.grantId) throw new TradingControlError('auth.credential_denied');
  const owner = { userId: row.user_id, sub: row.user_id, scopes: [] } as unknown as Principal;
  return svc.accountAdmission.admit(owner, riskPass('algo.child', 'not_an_order_on_our_book'), businessId, payload, {
    parentBusinessId,
    parentGrantId: parent.grantId,
  });
}
