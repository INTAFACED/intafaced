import type { VenueWithdrawalTerms, WithdrawalRoute } from '../../protocol/plain';
import { formatAmount, parseAmount } from '../../../shared/money';
import type { VenueWithdrawal } from '@intafaced/contracts/protocol-venue-account';

type Fees = Pick<VenueWithdrawal, 'fee' | 'networkFee'>;

/** One way out of the trading account, with what it costs and how long it takes. */
export interface WithdrawWay {
  readonly id: string;
  readonly chainId: number | null;
  readonly network: string | null;
  readonly token: { readonly address: string; readonly decimals: number } | null;
  readonly arrivalSeconds: number | null;
  readonly fees: Fees;
  /** What of `fees.fee` is taken once in the account's life, and what every send costs at most. Null when nothing. */
  readonly openingFee: string | null;
  readonly sendFee: string | null;
  /** Set on a fast way. The venue's standing one is asked for by naming none. */
  readonly route?: WithdrawalRoute;
}

const owed = (amount: string) => (parseAmount(amount) > 0n ? amount : null);

/** The fast ways that are open now, then the venue's standing one: what is left when none of them is. */
export function withdrawWays(terms: VenueWithdrawalTerms | null): readonly [...WithdrawWay[], WithdrawWay] {
  const on = terms?.arrivesOn;
  return [
    ...(terms?.fast ?? []).map((f) => ({
      id: String(f.chainId),
      chainId: f.chainId,
      network: f.network,
      token: { address: f.token, decimals: f.tokenDecimals },
      arrivalSeconds: f.arrivalSeconds,
      fees: {
        fee: { known: true as const, value: formatAmount(parseAmount(f.openingFee) + parseAmount(f.sendFee)) },
        networkFee: { known: true as const, value: f.networkFee },
      },
      openingFee: owed(f.openingFee),
      sendFee: owed(f.sendFee),
      route: { chainId: f.chainId, networkFee: f.networkFee, openingFee: f.openingFee },
    })),
    {
      id: 'standing',
      chainId: on?.chainId ?? null,
      network: on?.network ?? null,
      token: on ? { address: on.token, decimals: on.tokenDecimals } : null,
      arrivalSeconds: terms?.arrivalSeconds ?? null,
      fees: { fee: terms?.fee ?? { known: false }, networkFee: terms?.networkFee ?? { known: false } },
      openingFee: null,
      sendFee: null,
    },
  ];
}

/**
 * The way a withdrawal takes when nobody chose one: fast on the venue's own network, then the standing one there, then any other network.
 * A network the connected wallet doesn't show comes last, so the money lands where its owner sees it.
 */
export function defaultWay(ways: readonly [...WithdrawWay[], WithdrawWay], hides: (chainId: number) => boolean): WithdrawWay {
  const standing = ways.at(-1) as WithdrawWay;
  const seen = ways.filter((way) => way.chainId === null || !hides(way.chainId));
  const fast = seen.filter((way) => way.route);
  if (standing.chainId === null) return fast[0] ?? standing;
  return fast.find((way) => way.chainId === standing.chainId) ?? (seen.includes(standing) ? standing : (seen[0] ?? ways[0]));
}

/** The refusals that mean the review is out of date: what it showed has to be read and shown again before anything is signed. */
export const WAY_CHANGED: Readonly<Record<string, 'Way closed' | 'Way dearer'>> = {
  'trade.venue_withdrawal_route_closed': 'Way closed',
  'trade.venue_withdrawal_route_dearer': 'Way dearer',
};
