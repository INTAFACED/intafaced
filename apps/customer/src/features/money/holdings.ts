import { useSession } from '../session';
import { useResource } from '../../shared/resource';
import { formatAmount, parseAmount } from '../../shared/money';
import { t as copyText } from './copy';
import type { ActionField } from './components';
import { createMoneyClient, type Holding, type Space } from './client';

export type HeldAsset = { assetId: string; available: string };

export function heldAssets(holdings: readonly Holding[], spaces: readonly Pick<Space, 'assetId' | 'balance'>[] = []): HeldAsset[] {
  const byAsset = new Map<string, bigint>();
  const add = (assetId: string, value: string | null) => {
    if (!assetId || value === null) return;
    let amount: bigint;
    try {
      amount = parseAmount(value);
    } catch {
      return;
    }
    const known = byAsset.get(assetId);
    if (known === undefined || amount > known) byAsset.set(assetId, amount);
  };
  for (const holding of holdings) add(holding.assetId, holding.available);
  for (const space of spaces) if (!byAsset.get(space.assetId)) add(space.assetId, space.balance);
  const dollar = new Set(['USDT', 'USDC', 'USD']);
  return [...byAsset]
    .filter(([, amount]) => amount > 0n)
    .sort(([a], [b]) => Number(dollar.has(b)) - Number(dollar.has(a)) || a.localeCompare(b))
    .map(([assetId, amount]) => ({ assetId, available: formatAmount(amount) }));
}
export function assetSelectField(label: string, hint: string, assets: readonly HeldAsset[], name = 'assetId'): ActionField {
  return { name, label, hint, options: assets.map((asset) => ({ value: asset.assetId, label: asset.assetId })) };
}

export function useHoldings() {
  const { api, userId } = useSession();
  return useResource<{ assets: HeldAsset[]; spaces: Space[]; holdings: Holding[] }>(async (signal) => {
    if (!userId) return { ok: false, reason: 'unauthorized', message: copyText('components.sign.in.to.read.your.bank.information') };
    const overview = await createMoneyClient(api).overview(userId, 200, signal);
    const spaces = overview.spaces.ok ? overview.spaces.data : [];
    if (!overview.balances.ok && !overview.spaces.ok) return overview.balances;
    return { ok: true, data: { assets: heldAssets(overview.holdings, spaces), spaces, holdings: overview.holdings } };
  }, `${userId}:holdings`);
}

export type SpaceTotal = { assetId: string; inSpaces: string; spaceCount: number; accountQuantity: string | null; total: string | null };

export function spaceTotals(spaces: readonly Pick<Space, 'assetId' | 'balance' | 'kind'>[], holdings: readonly Holding[]): SpaceTotal[] {
  const sums = new Map<string, { sum: bigint; count: number }>();
  for (const space of spaces) {
    if (space.kind !== 'named') continue;
    let value: bigint;
    try {
      value = parseAmount(space.balance);
    } catch {
      continue;
    }
    const known = sums.get(space.assetId) ?? { sum: 0n, count: 0 };
    sums.set(space.assetId, { sum: known.sum + value, count: known.count + 1 });
  }
  const result: SpaceTotal[] = [];
  for (const [assetId, { sum, count }] of sums) {
    if (sum <= 0n) continue;
    const quantity = holdings.find((holding) => holding.assetId === assetId)?.quantity ?? null;
    let total: string | null = null;
    if (quantity !== null) {
      try {
        total = formatAmount(parseAmount(quantity) + sum);
      } catch {
        total = null;
      }
    }
    result.push({ assetId, inSpaces: formatAmount(sum), spaceCount: count, accountQuantity: quantity, total });
  }
  return result.sort((a, b) => a.assetId.localeCompare(b.assetId));
}
