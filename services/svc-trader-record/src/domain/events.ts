import type { RecordEvent } from '@intafaced/trader-record-contract';
import { CENT, mul, parseVenue, ZERO, type Amount, type Move } from '../money.js';
import type { Market } from '../venue/markets.js';

interface Base {
  /** Unix milliseconds. */
  readonly t: number;
  /** One answer of the venue lacked it where it should have been, and no other one has said so yet. Then nobody knows if it happened. */
  readonly isOpen?: boolean;
}

export interface Fill extends Base {
  readonly kind: 'fill';
  readonly coin: string;
  readonly market: Market;
  readonly buy: boolean;
  readonly px: Amount;
  readonly sz: Amount;
  /** What was held before this trade, by the venue's own account. */
  readonly start: Amount;
  readonly dir: string;
  readonly closed: Amount;
  /** The app's part is not in it. */
  readonly venueFee: Amount;
  readonly appFee: Amount;
  readonly feeToken: string;
  readonly crossed: boolean;
  readonly liquidated: boolean;
  readonly hash: string;
  readonly tid: string;
  /** The order this trade filled. */
  readonly oid: string;
  readonly app: string | null;
  /** The order that was signed names no app, so none took anything. */
  readonly isWithoutApp?: boolean;
  /** The TWAP order this is a piece of. Pieces carry no block number. */
  readonly twapId: string | null;
}

export interface Funding extends Base {
  readonly kind: 'funding';
  readonly coin: string;
  readonly token: string;
  readonly amount: Amount;
  /** The position it was paid on; for a whole day the average of its hours. */
  readonly position: Amount;
  readonly rate: Amount;
  /** A whole day in one row, and how many hours of it were paid. Null: one hour. */
  readonly samples: number | null;
}

export interface Transfer extends Base {
  readonly kind: 'transfer';
  readonly hash: string;
  readonly venueType: string;
  readonly row: RecordEvent['type'];
  readonly moves: readonly Move[];
  /** Paid for the transfer itself, positive. */
  readonly fees: readonly Move[];
  /**
   * Dollars that came into the account or left it, negative. For coins, what the venue says they were worth: only to compare with its own
   * sums, and in no figure of ours. Zero for staking, moves between own balances, and what the venue gives.
   */
  readonly external: Amount;
  /** What the venue adds to its own sum of money paid in and out: in whole cents, the rest cut off. */
  readonly netPaid: Amount;
  /** The same before the cents are cut off. */
  readonly beforeCut: Amount;
  /**
   * To or from a vault or staking. That counts as outside the account: the venue lists what goes in and out, and neither what is earned
   * there nor of which moment its figure for what is there now is.
   */
  readonly place: 'vault' | 'staking' | null;
  /** False: we don't know what this entry does to the money of this address. Then nothing that contains it can be signed. */
  readonly known: boolean;
  readonly note: string;
  /** The whole entry as the venue wrote it, its fields in the order of the alphabet. */
  readonly raw: string;
  /** Who is on the other side, when it is an address or a vault. */
  readonly other: string | null;
  /** Of a withdrawal: the moment it was signed, in milliseconds. */
  readonly signedAt: number | null;
  /** Of a withdrawal: its number at the bridge. */
  readonly nonce: string | null;
}

export type Event = Fill | Funding | Transfer;

export const notional = (fill: Fill): Amount => mul(fill.px, fill.sz);
const signed = (buy: boolean, amount: Amount): Amount => (buy ? amount : -amount);
export const sizeChange = (fill: Fill): Amount => signed(fill.buy, fill.sz);
const feeMove = (fill: Fill): Move => ({ token: fill.feeToken, amount: -(fill.venueFee + fill.appFee) });

/**
 * What an event does to the cash behind the account. For a perp it is the traded value itself, not the venue's `closedPnl`: that one is
 * rounded for each trade and drifts by cents over thousands of them, while this adds up exactly.
 */
export function rawMoves(event: Event): Move[] {
  if (event.kind === 'funding') return [{ token: event.token, amount: event.amount }];
  if (event.kind === 'transfer') return [...event.moves, ...event.fees.map((fee) => ({ token: fee.token, amount: -fee.amount }))];
  const cash = { token: event.market.token, amount: signed(!event.buy, notional(event)) };
  return event.market.kind === 'perp'
    ? [cash, feeMove(event)]
    : [cash, { token: event.market.base, amount: sizeChange(event) }, feeMove(event)];
}

type Delta = Readonly<Record<string, unknown>>;
const text = (delta: Delta, field: string): string => {
  const value = delta[field];
  return typeof value === 'string' ? value : '';
};
const amountOf = (delta: Delta, field: string): Amount => (text(delta, field) === '' ? ZERO : parseVenue(text(delta, field)));

/** The same for the same content, whatever the order of the fields. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  const fields = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1));
  return `{${fields.map(([name, field]) => `${JSON.stringify(name)}:${canonical(field)}`).join(',')}}`;
}

/** Types that move money we can account for, or that move none at all. Any other type stops the signature, and is named. */
export function transferOf(
  address: string,
  { t, hash, venueType, delta }: { t: number; hash: string; venueType: string; delta: Delta },
): Transfer {
  const usd = (amount: Amount): Move[] => [{ token: 'USDC', amount }];
  const raw = canonical(delta);
  const made = (
    row: Transfer['row'],
    { moves, external, note, rest = {} }: { moves: Move[]; external: Amount; note: string; rest?: Partial<Transfer> | undefined },
  ): Transfer => {
    const fees = rest.fees ?? [];
    const paid = external - fees.reduce((sum, move) => sum + (move.token === 'USDC' ? move.amount : ZERO), ZERO);
    // The venue does not count what goes to its own vaults and to staking.
    const own = rest.place ? paid - external : paid;
    const netPaid = (own / CENT) * CENT;
    return {
      kind: 'transfer',
      t,
      hash,
      venueType,
      row,
      moves,
      external,
      netPaid,
      beforeCut: own,
      place: null,
      known: true,
      note,
      raw,
      other: null,
      signedAt: null,
      nonce: null,
      ...rest,
      fees,
    };
  };
  const usdc = amountOf(delta, 'usdc');
  // Which way it goes is in the type and in who sends to whom. An amount below nothing would turn it round, so we don't know what it means.
  if (['usdc', 'amount', 'usdcValue', 'fee', 'nativeTokenFee', 'netWithdrawnUsd'].some((field) => amountOf(delta, field) < ZERO))
    return made('other', {
      moves: [],
      external: ZERO,
      note: `${venueType} with an amount below nothing: we do not know what this does`,
      rest: { known: false },
    });
  const fee = (token: string, field = 'fee'): Move[] =>
    amountOf(delta, field) === ZERO ? [] : [{ token, amount: amountOf(delta, field) }];
  const from = text(delta, 'user').toLowerCase();
  const to = text(delta, 'destination').toLowerCase();
  const inside = from === address && to === address;
  const other = to === address ? `from ${from}` : `to ${to}`;
  const side = { other: to === address ? from : to };
  const vault = text(delta, 'vault').toLowerCase();
  // An entry between other people is not one of this address, whatever list it is in.
  const named = [from, to].filter((who) => who !== '');
  if (named.length > 0 && !named.includes(address) && vault !== address)
    return made('other', { moves: [], external: ZERO, note: `${venueType} between other addresses`, rest: { known: false } });

  switch (venueType) {
    case 'deposit':
      return made('deposit', { moves: usd(usdc), external: usdc, note: 'deposit' });
    case 'withdraw':
      return made('withdrawal', {
        moves: usd(-usdc),
        external: -usdc,
        note: 'withdrawal',
        rest: {
          fees: fee('USDC'),
          signedAt: typeof delta.nonce === 'number' ? Math.floor(delta.nonce / 1_000) : null,
          nonce: typeof delta.nonce === 'number' ? String(delta.nonce) : null,
        },
      });
    case 'accountClassTransfer':
      return made('internal', { moves: [], external: ZERO, note: 'between own balances' });
    // Says that a liquidation happened. The trades it led to are trades like any other.
    case 'liquidation':
      return made('internal', { moves: [], external: ZERO, note: 'liquidation' });
    case 'internalTransfer':
    case 'subAccountTransfer': {
      if (inside) return made('internal', { moves: [], external: ZERO, note: 'between own balances', rest: { fees: fee('USDC') } });
      const what = venueType === 'subAccountTransfer' ? 'sub-account transfer ' : '';
      // The first transfer to a new account costs a dollar, and this kind takes it from what arrives.
      return to === address
        ? made('transfer_in', { moves: usd(usdc), external: usdc, note: what + other, rest: { ...side, fees: fee('USDC') } })
        : made('transfer_out', { moves: usd(-usdc), external: -usdc, note: what + other, rest: side });
    }
    case 'send':
    case 'spotTransfer': {
      const token = text(delta, 'token').split(':')[0] ?? '';
      const amount = amountOf(delta, 'amount');
      const value = amountOf(delta, 'usdcValue');
      const fees = from === address ? [...fee(text(delta, 'feeToken') || 'USDC'), ...fee('HYPE', 'nativeTokenFee')] : [];
      if (inside) return made('internal', { moves: [], external: ZERO, note: 'between own balances', rest: { fees } });
      return to === address
        ? made('transfer_in', { moves: [{ token, amount }], external: value, note: other, rest: side })
        : made('transfer_out', { moves: [{ token, amount: -amount }], external: -value, note: other, rest: { ...side, fees } });
    }
    case 'vaultCreate':
    case 'vaultDeposit':
      return made('to_vault', {
        moves: usd(-usdc),
        external: -usdc,
        note: `into vault ${vault}`,
        rest: { other: vault, place: 'vault', fees: fee('USDC') },
      });
    case 'vaultWithdraw':
      return made('from_vault', {
        moves: usd(amountOf(delta, 'netWithdrawnUsd')),
        external: amountOf(delta, 'netWithdrawnUsd'),
        note: `out of vault ${vault}`,
        rest: {
          other: vault,
          place: 'vault',
        },
      });
    case 'vaultDistribution':
    case 'vaultLeaderCommission':
      return made('from_vault', {
        moves: usd(usdc),
        external: usdc,
        note: `paid out by vault ${text(delta, 'vault')}`,
        rest: { place: 'vault' },
      });
    case 'cStakingTransfer': {
      const amount = amountOf(delta, 'amount');
      const into = delta.isDeposit === true;
      return made(into ? 'to_staking' : 'from_staking', {
        moves: [{ token: text(delta, 'token') || 'HYPE', amount: into ? -amount : amount }],
        external: ZERO,
        note: into ? 'into staking' : 'out of staking',
        rest: { place: 'staking' },
      });
    }
    case 'spotGenesis':
      return made('reward', {
        moves: [{ token: text(delta, 'token'), amount: amountOf(delta, 'amount') }],
        external: ZERO,
        note: 'coins given out at the start of a coin',
      });
    case 'rewardsClaim':
      return made('reward', {
        moves: [{ token: text(delta, 'token') || 'USDC', amount: amountOf(delta, 'amount') }],
        external: ZERO,
        note: 'rewards claimed',
      });
    case 'accountActivationGas':
    case 'deployGasAuction':
      return made('other', { moves: [], external: ZERO, note: venueType, rest: { fees: fee(text(delta, 'token') || 'USDC', 'amount') } });
    default:
      return made('other', { moves: [], external: ZERO, note: `${venueType}: we do not know what this does`, rest: { known: false } });
  }
}
