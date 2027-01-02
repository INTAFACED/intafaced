/** The ways money can go now, with what each really costs and how long it takes. A way today's services can't take isn't here. */
import { withdrawWays, type WithdrawWay } from '../../../features/money/move/move-flow';
import { depositCoin, type DoorIn, type VenueWithdrawalTerms } from '../../../features/protocol/plain';
import { add, dec, str, sumOf, ZERO, type Scaled } from '../../../data/decimal';
import { CENT } from '../../base/cents.ts';
import type { Dec } from '../../plug';
import type { Because, Way, Where } from '../../plug/money';
import type { Soon } from '../moves/sending/pace';
import { BY_US, nameOf, plus, unreal, whyLess } from '../moves/sending/ways';
import { has, type Answer } from '../store';
import type { Coin, Network } from './have';

export interface WaysIn {
  readonly address: string;
  readonly exchange: string;
  /** Null: the exchange takes no deposits from a wallet. */
  readonly route: Answer<DoorIn | null>;
  readonly networks: readonly Network[];
  /** Whether our service sends this very coin of the wallet and pays for it. */
  /** What a network takes now of its own coin. */
  readonly ownFee?: (chainId: number) => Dec | null;
  readonly sentByUs?: (coin: { readonly chainId: number; readonly token: string | null }) => boolean;
  /** The same into trading and Spending. */
  readonly movedByUs?: (coin: { readonly chainId: number; readonly token: string | null }) => boolean;
  /** What may leave trading. Null: that couldn't be read. */
  readonly leaves: Dec | null;
  /** Why less may leave than lies free there, where the exchange says it. */
  readonly because?: readonly Because[];
  /** Play money that can’t leave (`stays`). */
  readonly stays: boolean;
  readonly dollar: string;
  readonly terms: Answer<VenueWithdrawalTerms>;
  /** What may leave Spending, coin by coin, and who keeps it. Null: there is none. */
  readonly spending: { readonly label: string; readonly leaves: readonly Coin[] | null } | null;
  /** Dollars lie in the own wallet here: from Spending there is a way out and none in. */
  readonly staysHome?: boolean;
  /** Where Spending takes money in, and what the partner keeps of it. Null: it takes none now. */
  readonly into: ({ readonly chainId: number; readonly token?: string; readonly fee: Dec | null; readonly asset: string } & Soon) | null;
}
const PLAY: Way['off'] = { words: 'Not real money. It can’t leave INTAFACED.', until: null, closed: true };
const NEVER_BACK = 'You can’t undo it.';
const of = (value: Dec | null | undefined): Scaled => dec(value) ?? ZERO;
const off = (words: string | null): Way['off'] => (words === null ? null : { words, until: null });
const HANDED_IN = { feeWords: BY_US.feeWords, weSend: BY_US.weSend } as const;
const UNSAID_FEE = 'The Spending fee is unknown right now.';
const place: Record<Where, string> = {
  trading: 'your trading account',
  wallet: 'your wallet',
  spending: 'Spending',
  savings: 'savings',
  protected: 'protected money',
  ideas: 'your ideas and copies',
  orders: 'your wallet for orders',
};

function short(where: Where, asset: string, most: Scaled, least: Scaled | null): string | null {
  if (most <= ZERO) return `No ${asset} in ${place[where]} can be withdrawn now.`;
  return least !== null && most < least ? `The minimum is ${str(least)} ${asset}, and ${place[where]} has less.` : null;
}

/** Why nobody knows what of this coin lies on a network. Null: it was read. */
const unsaid = ({ coins, unread }: Network, asset: string): string | null =>
  !has(coins)
    ? 'Your wallet can’t be read right now.'
    : unread.includes(asset)
      ? `The ${asset} in your wallet can’t be read right now.`
      : null;
/** What a wallet has there: only a coin whose contract is known for sure. */
const holds = ({ coins }: Network): readonly Coin[] => (has(coins) ? coins.value.filter((one) => one.sure && of(one.amount) > ZERO) : []);
/** The coin a network takes its fee in, where the wallet has nothing of it. Null: it has some. Undefined: nobody knows. */
function lacksGas(net: Network): string | null | undefined {
  if (!has(net.coins) || net.gas === null || net.unread.includes(net.gas)) return undefined;
  return holds(net).some((one) => one.asset === net.gas) ? null : net.gas;
}
/** A wallet with nothing in it stays so until something comes in. */
const empty = (most: Scaled, why: Way['off']): Way['off'] => (why && most <= ZERO ? { ...why, closed: true } : why);

export function waysOf(all: WaysIn): Way[] {
  const out: Way[] = [];
  const { route, networks, dollar } = all;
  const door = has(route) ? route.value : null;
  // the exchange names the balance it credits (`USDC-PERP`); what a person sends is the coin
  const coin = door ? depositCoin(door) : dollar;
  const inByUs = door !== null && !door.circle && all.movedByUs?.(door) === true;

  // ---- from outside
  const home = networks.find((one) => one.chainId === door?.chainId) ?? networks[0];
  if (home) {
    out.push({
      id: 'in',
      from: 'outside',
      to: 'wallet',
      asset: coin,
      most: null,
      least: null,
      fee: '0',
      feeWords: 'You pay $0. The sender pays the network fee',
      takes: null,
      needs: [],
      legs: 1,
      off: null,
      address: all.address,
      network: home.name,
      dangers: [`Send on ${home.name} only. On another network it may be lost.`, ...notReal(home.name)],
    });
  }
  // an exchange that gives each person an address of their own can be paid from anywhere
  if (door?.credits === 'account') {
    const network = nameOf(door.chainId, door.network ?? null);
    out.push({
      id: 'in-trading',
      from: 'outside',
      to: 'trading',
      asset: coin,
      most: null,
      least: door.minimum ?? null,
      fee: '0',
      feeWords: 'You pay $0. The sender pays the network fee',
      takes: door.arrivalSeconds ?? null,
      needs: [],
      legs: 1,
      off: null,
      address: door.address,
      ...(network ? { network } : {}),
      dangers: [...dangersOf(door), ...notReal(network)],
    });
  }

  // ---- out of the wallet, network by network
  for (const net of networks) {
    if (!has(net.coins) && net.coins.missing === 'loading') continue;
    const coins = holds(net);
    const gas = net.gas;
    const lacks = lacksGas(net);
    const dry = lacks ? `You need ${lacks} on ${net.name} for the network fee.` : null;
    const feeWords = gas === null ? 'Network fee applies' : `Network fee paid in ${gas}`;
    if (door && door.chainId === net.chainId && door.credits !== 'account') {
      const most = sumOf(coins.filter((one) => one.asset === coin).map((one) => of(one.amount)));
      const why = most > ZERO ? null : unsaid(net, coin);
      out.push({
        id: `wallet-trading-${coin}`,
        from: 'wallet',
        to: 'trading',
        asset: coin,
        most: why === null ? str(most) : null,
        least: door.minimum ?? null,
        fee: door.circle?.fee ?? '0',
        feeWords: door.circle ? `${door.circle.fee} ${coin} to Circle for the transfer. ${feeWords}` : feeWords,
        takes: door.arrivalSeconds ?? null,
        needs: ['signature'],
        legs: 1,
        off: why === null ? empty(most, off(short('wallet', coin, most, dec(door.minimum)) ?? (inByUs ? null : dry))) : off(why),
        network: net.name,
        dangers: dangersOf(door),
        ...(inByUs ? HANDED_IN : {}),
      });
    }
    if (all.spending && !all.staysHome && all.into?.chainId === net.chainId) {
      const { asset, fee, takes, chainId, token = null } = all.into;
      const byUs = all.movedByUs?.({ chainId, token }) === true;
      const most = sumOf(coins.filter((one) => one.asset === asset).map((one) => of(one.amount)));
      const why = most > ZERO ? null : unsaid(net, asset);
      out.push({
        id: `wallet-spending-${asset}`,
        from: 'wallet',
        to: 'spending',
        asset,
        most: why === null ? str(most) : null,
        least: null,
        fee,
        feeWords,
        takes,
        needs: ['signature'],
        legs: 1,
        off: off(why ?? short('wallet', asset, most, null) ?? (byUs ? null : dry) ?? (fee === null ? UNSAID_FEE : null)),
        network: net.name,
        dangers: [],
        ...(byUs ? HANDED_IN : {}),
      });
    }
    for (const one of coins) {
      const byUs = all.sentByUs?.({ chainId: net.chainId, token: one.token ?? null }) === true;
      const ownFee = one.asset === gas && !byUs ? all.ownFee?.(net.chainId) : null;
      out.push({
        id: `wallet-somebody-${one.asset}${net === networks[0] ? '' : `-${net.chainId}`}`,
        from: 'wallet',
        to: 'somebody',
        asset: one.asset,
        most: one.amount,
        least: null,
        // paid in the same coin it comes off the amount, and nobody knows how much before it is asked for
        fee: one.asset === gas ? null : '0',
        ...(ownFee ? { ownFee } : {}),
        feeWords: one.asset === gas ? `The network fee is also paid from your ${gas}` : feeWords,
        takes: null,
        needs: ['signature'],
        legs: 1,
        off: byUs ? null : off(dry),
        network: net.name,
        chainId: net.chainId,
        dangers: [NEVER_BACK],
        ...(byUs ? BY_US : {}),
      });
    }
  }

  // ---- out of trading, the best way first
  const [terms, may] = [has(all.terms) ? all.terms.value : null, dec(all.leaves)];
  const ways = withdrawWays(terms);
  const less = whyLess(all.because);
  const whyNot = (least: Scaled | null): string | null => {
    const words = may === null ? 'Your withdrawable trading balance can’t be read right now.' : short('trading', dollar, may, least);
    return words && [words, less.because].filter(Boolean).join(' ');
  };
  for (const way of ways) {
    const cost = costOf(way);
    const least = way.fees.networkFee.known ? add(cost ?? ZERO, CENT) : null;
    const network = nameOf(way.chainId, way.network);
    const net = networks.find((one) => one.chainId === way.chainId);
    // what comes back by our service needs none of the network's coin
    const dry = inByUs && net?.chainId === door?.chainId ? null : net && lacksGas(net);
    out.push({
      id: `trading-wallet-${dollar}${way === ways[0] ? '' : `-${way.id}`}`,
      from: 'trading',
      to: 'wallet',
      asset: dollar,
      most: may === null ? null : str(may > ZERO ? may : ZERO),
      least: least === null ? null : str(least),
      fee: cost === null ? null : str(cost),
      feeWords: cost === null ? 'Fee unknown right now' : `${str(cost)} ${dollar} to ${all.exchange}`,
      takes: way.arrivalSeconds,
      needs: ['code', 'signature'],
      legs: 1,
      off: all.stays ? PLAY : off(whyNot(least)),
      ...(network ? { network } : {}),
      ...(dry === undefined ? {} : { dry }),
      ...less,
      dangers: [],
    });
  }

  // the same way out, to the address where Spending takes it in
  const there = all.spending && all.into && !all.staysHome ? (ways.find((one) => one.chainId === all.into?.chainId) ?? null) : null;
  if (all.spending && there) {
    const [cost, kept] = [costOf(there), dec(all.into?.fee)];
    const fee = cost === null || kept === null ? null : add(cost, kept);
    const least = fee === null ? null : add(fee, CENT);
    const onto = nameOf(there.chainId, there.network);
    out.push({
      id: `trading-spending-${dollar}`,
      from: 'trading',
      to: 'spending',
      asset: dollar,
      most: may === null ? null : str(may > ZERO ? may : ZERO),
      least: least === null ? null : str(least),
      fee: fee === null ? null : str(fee),
      feeWords:
        cost === null
          ? 'Fee unknown right now'
          : kept === null
            ? `${str(cost)} ${dollar} to ${all.exchange}. What ${all.spending.label} takes isn’t known before`
            : kept === ZERO
              ? `${str(cost)} ${dollar} to ${all.exchange}`
              : `${str(cost)} ${dollar} to ${all.exchange} and ${str(kept)} to ${all.spending.label}`,
      takes: plus(there.arrivalSeconds, all.into?.takes ?? null),
      needs: ['code', 'signature'],
      legs: 1,
      off: all.stays ? PLAY : off(whyNot(least)),
      ...(onto ? { network: onto } : {}),
      ...less,
      dangers: [],
    });
  }

  // ---- out of Spending, into the wallet, and from there on to trading
  if (all.spending && all.into)
    for (const one of (all.spending.leaves ?? []).filter(({ asset }) => asset === all.into?.asset)) {
      const { fee, chainId, mined } = all.into;
      const base = {
        from: 'spending',
        asset: one.asset,
        most: one.amount,
        fee: fee === null ? null : '0',
        takes: mined,
        needs: ['signature'],
      } as const;
      const why = (least: Scaled | null) => off(short('spending', one.asset, of(one.amount), least) ?? (fee === null ? UNSAID_FEE : null));
      const onto = nameOf(chainId, null);
      out.push({
        ...base,
        id: `spending-wallet-${one.asset}`,
        to: 'wallet',
        least: null,
        feeWords: 'Spending takes nothing for it',
        legs: 1,
        off: why(null),
        ...(onto ? { network: onto } : {}),
        dangers: [],
      });
      const net = networks.find((each) => each.chainId === door?.chainId);
      if (door && door.credits !== 'account' && coin === one.asset)
        out.push({
          ...base,
          id: `spending-trading-${one.asset}`,
          to: 'trading',
          least: door.minimum ?? null,
          takes: plus(mined, door.arrivalSeconds ?? null),
          feeWords: inByUs ? BY_US.feeWords : net?.gas ? `The network’s fee is paid in ${net.gas}` : 'The network takes a fee',
          legs: 2,
          off: why(dec(door.minimum)),
          ...(net ? { network: net.name } : {}),
          dangers: dangersOf(door),
        });
    }
  return out;
}

/** All that is taken: what comes off the amount and what is taken beside it. Null: the exchange doesn't say what the network takes. */
function costOf({ fees }: WithdrawWay): Scaled | null {
  if (!fees.networkFee.known) return null;
  return add(of(fees.networkFee.value), fees.fee.known ? of(fees.fee.value) : ZERO);
}
/** Whoever sends real dollars to an address like this one loses them. */
const notReal = (network: string | null): string[] => (unreal(network) ? ['Don’t send real money here. It won’t reach your account.'] : []);
function dangersOf(door: DoorIn): string[] {
  return [
    ...(door.minimum ? [`Less than ${door.minimum} ${depositCoin(door)} is never credited and can’t be recovered.`] : []),
    ...(door.warning ? [door.warning] : []),
  ];
}
