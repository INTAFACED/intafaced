import { add, formatAmount, isZero, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { hasSubAccountReads, VenueRefusalError, type AsOf, type UserVenue } from '@intafaced/venue-contracts';
import type { VenueWalletConnectionGate } from '../venue/wallet-connection.js';

export interface VenueLeft {
  readonly positions: number;
  readonly orders: number;
  /** Their wallet was made here and nothing but this account opens it: closing now would lock up whatever is in it, now or later. */
  readonly walletNotKept: boolean;
  /** What is in their accounts at the venues, per coin and exact. Nobody but them ever moves it. */
  readonly balances: readonly { readonly assetId: string; readonly amount: string }[];
}

export interface VenueLeftDeps {
  readonly doors: readonly { venue(): Promise<UserVenue> }[];
  readonly wallets: Pick<VenueWalletConnectionGate, 'walletsOf'>;
}

/** A venue that has no such thing holds nothing in it. Whatever else goes wrong stays unread, and then nobody may close. */
async function offered<T>(read: (() => Promise<AsOf<T>>) | undefined): Promise<T | null> {
  if (!read) return null;
  try {
    return (await read()).value;
  } catch (err) {
    if (err instanceof VenueRefusalError && err.refusal.code === 'not_offered') return null;
    throw err;
  }
}

/**
 * What a person still has outside our own books: at every venue, for every wallet of theirs, sub-accounts included. A closed account
 * can't come back to look after a trade, so one that couldn't be read throws and is never taken for none.
 */
export async function readVenueLeft(deps: VenueLeftDeps, userId: string): Promise<VenueLeft> {
  const { made, connected } = await deps.wallets.walletsOf(userId);
  const owners = new Set([...connected, ...(made ? [made.address] : [])].map((address) => address.toLowerCase()));
  const totals = new Map<string, Amount>();
  let positions = 0;
  let orders = 0;
  const count = (asset: string, amount: Amount) => totals.set(asset, add(totals.get(asset) ?? ZERO, amount));
  const readAccount = async (venue: UserVenue, owner: string, subAccount: string | null) => {
    const account = { venueId: venue.venue.id, owner, subAccount };
    const [held, open, waiting, vaults] = await Promise.all([
      venue.balances(account),
      venue.positions(account),
      venue.openOrders(account),
      offered(subAccount === null ? venue.vaultHoldings?.bind(venue, account) : undefined),
    ]);
    for (const balance of held.value) count(balance.asset, balance.total);
    for (const vault of vaults?.positions ?? []) count(vault.asset, vault.equity);
    positions += open.value.length;
    orders += waiting.value.length;
  };
  if (owners.size > 0)
    await Promise.all(
      deps.doors.map(async (door) => {
        const venue = await door.venue();
        await Promise.all(
          [...owners].map(async (owner) => {
            const main = { venueId: venue.venue.id, owner, subAccount: null };
            const subs = await offered(hasSubAccountReads(venue) ? () => venue.subAccounts(main) : undefined);
            await Promise.all([null, ...(subs ?? []).map((sub) => sub.subAccount)].map((sub) => readAccount(venue, owner, sub)));
          }),
        );
      }),
    );
  return {
    positions,
    orders,
    walletNotKept: made !== null && !made.test && made.keptAt === null,
    balances: [...totals]
      .filter(([, amount]) => !isZero(amount))
      .map(([assetId, amount]) => ({ assetId, amount: formatAmount(amount) }))
      .sort((a, b) => a.assetId.localeCompare(b.assetId)),
  };
}
