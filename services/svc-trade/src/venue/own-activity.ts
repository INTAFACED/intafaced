import { add, formatAmount, type Amount } from '@intafaced/ledger-client/money';
import { hasSubAccountReads, isTestVenue, VenueRefusalError, type UserVenue, type UserVenueMarket } from '@intafaced/venue-contracts';
import type { TradeVenueActivity, TradeVenueOwnMove } from '@intafaced/contracts';
import type { PreparedActionStore } from './prepared-action-store.js';
import { OWN_MOVE_PREFIX } from './user-venue-door.js';
import { moveKey as agentMoveKey } from './agent-account.js';

const BEGINNING = new Date(0);

const later = (a: Date, b: Date) => (a.getTime() >= b.getTime() ? a : b);

export async function readOwnVenueActivity(deps: {
  venue: (() => Promise<UserVenue>) | null;
  store: PreparedActionStore;
  userId: string;
}): Promise<TradeVenueActivity> {
  if (!deps.venue) return { state: 'off' };
  const venue = await deps.venue();
  const venueId = venue.venue.id;
  const owned = await deps.store.ownerSignedAccounts(deps.userId, venueId);
  const test = isTestVenue(venue.venue);
  if (owned.length === 0) return { state: 'read', test, accounts: [] };
  const markets = await venue.markets(null);
  const spot = new Map<string, UserVenueMarket>();
  for (const m of markets.value) if (m.kind === 'spot') spot.set(m.symbol, m);
  const moves = await ownMoves(venue, deps.store, deps.userId, [...new Set(owned.map((a) => a.owner))]);
  const listed = [...owned];
  for (const [owner, list] of moves) {
    for (const m of list) {
      if (!listed.some((a) => a.owner === owner && a.subAccount === m.subAccount)) listed.push({ owner, subAccount: m.subAccount });
    }
  }
  listed.sort((a, b) => a.owner.localeCompare(b.owner) || (a.subAccount ?? '').localeCompare(b.subAccount ?? ''));
  const accounts = [];
  for (const { owner, subAccount } of listed) {
    const account = { venueId, owner, subAccount };
    const readArrivals = async () => {
      if (!venue.arrivals) return null;
      try {
        return await venue.arrivals(account);
      } catch (err) {
        if (err instanceof VenueRefusalError && err.refusal.code === 'not_offered') return null;
        throw err;
      }
    };
    const readStaking = async () => {
      if (subAccount !== null || !venue.stakingAccount) return null;
      try {
        return await venue.stakingAccount(account);
      } catch (err) {
        if (err instanceof VenueRefusalError && err.refusal.code === 'not_offered') return null;
        throw err;
      }
    };
    const [balances, fills, arrivals, staking] = await Promise.all([
      venue.balances(account),
      venue.fills(account, BEGINNING),
      readArrivals(),
      readStaking(),
    ]);
    const spotFills = [];
    for (const f of [...fills.value].sort((a, b) => a.filledAt.getTime() - b.filledAt.getTime() || a.fillId.localeCompare(b.fillId))) {
      const market = spot.get(f.symbol);
      if (!market) continue;
      const fee: Amount = add(f.venueFee, f.builderFee);
      spotFills.push({
        fillId: f.fillId,
        symbol: f.symbol,
        base: market.baseAsset,
        quote: market.quoteAsset,
        side: f.side,
        price: formatAmount(f.price),
        amount: formatAmount(f.amount),
        fee: formatAmount(fee),
        feeAsset: f.feeAsset,
        filledAt: f.filledAt.toISOString(),
      });
    }
    const stakingRewards =
      staking === null
        ? []
        : [...staking.value.rewards.recent].reverse().map((r, index) => ({
            arrivalId: `staking-reward:${r.validator.toLowerCase()}:${r.rewardedAt.toISOString()}:${index}`,
            kind: 'reward' as const,
            asset: staking.value.asset,
            amount: r.amount,
            arrivedAt: r.rewardedAt,
          }));
    const mergedAsOf = [balances.asOf, fills.asOf, ...(arrivals ? [arrivals.asOf] : []), ...(staking ? [staking.asOf] : [])].reduce(later);
    accounts.push({
      venueId,
      owner,
      subAccount,
      balances: balances.value.map((b) => ({ asset: b.asset, total: formatAmount(b.total) })),
      fills: spotFills,
      ...(subAccount === null ? { transfers: moves.get(owner) ?? [] } : {}),
      ...(arrivals === null
        ? {}
        : {
            arrivals: [...arrivals.value, ...stakingRewards]
              .sort((a, b) => a.arrivedAt.getTime() - b.arrivedAt.getTime() || a.arrivalId.localeCompare(b.arrivalId))
              .map((a) => ({
                arrivalId: a.arrivalId,
                kind: a.kind,
                asset: a.asset,
                amount: formatAmount(a.amount),
                arrivedAt: a.arrivedAt.toISOString(),
              })),
          }),
      asOf: mergedAsOf.toISOString(),
    });
  }
  return { state: 'read', test, accounts };
}

async function ownMoves(
  venue: UserVenue,
  store: PreparedActionStore,
  userId: string,
  owners: readonly string[],
): Promise<Map<string, TradeVenueOwnMove[]>> {
  const out = new Map<string, TradeVenueOwnMove[]>();
  if (!hasSubAccountReads(venue)) return out;
  const rows = [...(await store.listByPrefix(userId, OWN_MOVE_PREFIX)), ...(await store.listByPrefix(userId, agentMoveKey('')))];
  for (const row of rows) {
    const p = row.prepared;
    const owner = p.account.owner.toLowerCase();
    if (p.intent.kind !== 'sub_account_transfer' || row.signature === null) continue;
    if (p.venueId !== venue.venue.id || p.account.subAccount !== null || !owners.includes(owner)) continue;
    const record = (await venue.transfer({ venueId: p.venueId, owner, subAccount: null }, p.nonce)).value;
    if (record === null || record.status !== 'done') continue;
    const list = out.get(owner) ?? [];
    list.push({
      moveId: record.nonce,
      subAccount: record.subAccount.toLowerCase(),
      direction: record.direction,
      asset: record.asset,
      amount: formatAmount(record.amount),
      settledAt: record.settledAt.toISOString(),
    });
    out.set(owner, list);
  }
  for (const list of out.values()) list.sort((a, b) => a.settledAt.localeCompare(b.settledAt) || a.moveId.localeCompare(b.moveId));
  return out;
}
