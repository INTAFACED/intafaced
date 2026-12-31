import { ACCOUNT_LOOK_BEFORE, ACCOUNT_LOOK_READ } from '@intafaced/contracts/trade-account-copy-procedures';
import type { ApiClient } from '../../../../shared/api';
import type { PastPay } from '../../../plug/payday.ts';

const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 1500));

/** An isolated public reading. No copy, no changes to the signed-in person's account. */
export async function readPayHistory(api: Pick<ApiClient, 'call'>, address: string, signal: AbortSignal): Promise<PastPay | null> {
  if (!/^0x[\da-f]{40}$/i.test(address) || signal.aborted) return null;
  const visitor = crypto.randomUUID();
  for (let i = 0; i < 20 && !signal.aborted; i++) {
    if (i) await pause();
    const answer = await api.call(ACCOUNT_LOOK_READ, i ? { visitor } : { visitor, address }, { signal });
    const reading = answer.ok && answer.data.reading;
    if (!reading || reading.state === 'failed' || reading.byKey) return null;
    if (reading.state !== 'done') continue;
    const found = reading.found;
    if (!found?.steady || found.address?.toLowerCase() !== address.toLowerCase()) return null;
    for (let attempt = 0; attempt < 30 && !signal.aborted; attempt++) {
      if (attempt) await pause();
      const response = await api.call(ACCOUNT_LOOK_BEFORE, { visitor, reading: reading.id }, { signal });
      const past = response.ok && response.data.before;
      if (!past || past.lent) return null;
      if (past.state === 'coming') continue;
      if (past.state !== 'here' || past.closed.some((t) => !t.trade)) return null;
      const from = past.from === null ? null : Date.parse(past.from);
      const trades = past.closed.map((t) => ({
        market: t.symbol,
        openedAt: Date.parse(t.trade!.openedAt),
        closedAt: Date.parse(t.closedAt),
        result: t.result,
      }));
      const fills = past.fills.map((f) => ({ ...f, market: f.symbol, at: Date.parse(f.at) }));
      if (
        (from !== null && !Number.isFinite(from)) ||
        trades.some((t) => !Number.isFinite(t.openedAt) || !Number.isFinite(t.closedAt) || t.openedAt > t.closedAt) ||
        fills.some((f) => !Number.isFinite(f.at))
      )
        return null;
      // A flip can open a position in the fill that closed its predecessor. Before that close this position cannot have existed.
      const open = found.positions.map(({ symbol: market }) => ({
        market,
        openedAt: trades.find((t) => t.market === market)?.closedAt ?? null,
      }));
      return { from, trades, fills, open, withdrawals: [] };
    }
    return null;
  }
  return null;
}
