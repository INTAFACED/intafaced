/**
 * What a move between trading and the wallet would do: what may leave, what it costs and what lands. The preview, the review and the
 * last look before it leaves all use these sums, so they can't disagree. An amount nobody knows stops the move and is never a zero.
 */
import { add, compare, dec, str, sub, ZERO, type Scaled } from '../../../../data/decimal';
import { CENT } from '../../../base/cents.ts';
import type { WithdrawWay } from '../../../../features/money/move/move-flow';
import { PAR_ASSETS } from '../../../../features/money/screen/standing';
import { canonicalAmount, networkLabel, type DoorIn } from '../../../../features/protocol/plain';
import type { Dec } from '../../../plug';
import type { MoneyDraft, MoneyPreview, MoneyProblem, Place, Way, Where } from '../../../plug/money';
import type { Behind } from '../../../plug/spend';
import { shown } from '../../orders/words';

/**
 * Play money that nothing takes to a wallet or back. A practice exchange with a TEST network behind it names the door where it takes
 * dollars in: from there they go in and out like any others.
 */
export const stays = (up: { readonly venue: { readonly practice?: boolean }; readonly deposit?: unknown } | null | undefined): boolean =>
  up?.venue.practice === true && !up.deposit;

/** Who keeps the trading account, by name. The practice exchange is ours, and "practice" is no name that a person would know. */
export const keeperOf = (
  up: { readonly venue: { readonly practice?: boolean; readonly displayName: string } } | null | undefined,
): string | undefined => (up?.venue.practice ? 'INTAFACED' : up?.venue.displayName);

/** The exchange and the networks know dollars to a millionth. */
const PLACES = 6;
export const many = (amount: Dec, coin: string): string => `${shown(amount)} ${coin}`;
/** Cut off after the last digit that the coin has: never more than there is. */
export const cut = (value: Scaled, places: number = PLACES): Scaled =>
  value <= ZERO ? ZERO : value - (value % 10n ** BigInt(18 - Math.min(18, places)));
/** " in about 5 minutes", from seconds. */
export const about = (seconds: number | null): string => {
  if (seconds === null) return '';
  return seconds < 90 ? ` in about ${seconds} seconds` : ` in about ${Math.round(seconds / 60)} minutes`;
};
/** One network, one name, on the way in as on the way out: ours where we know the network, or else what the exchange calls it. */
export const nameOf = (chainId: number | null, said: string | null): string | null => {
  const { known, name } = networkLabel(chainId);
  return known ? name : said;
};
/** Nothing on these networks can be bought or sold for real money. Whoever gets a coin there has to know it, so a move that can't be undone says it. */
export const unreal = (network: string | null): boolean => network !== null && /\bSepolia\b/.test(network);
/** What loses money that goes to somebody. */
export const dangersThere = (coin: string, network: string | null): string[] => [
  'You can’t undo it.',
  ...(network === null
    ? []
    : [`It arrives on ${network}${unreal(network) ? ' and isn’t real money' : ''}. Be sure that they take ${coin} there.`]),
];
export const PLACE: Readonly<Record<Where, string>> = {
  trading: 'trading',
  wallet: 'your wallet',
  spending: 'Spending',
  savings: 'savings',
  protected: 'protected money',
  ideas: 'your ideas and copies',
  orders: 'your wallet for orders',
};

/** What a way out costs: what comes off on its way, and what the exchange takes from the account beside it. Null: it doesn't say. */
export function costOf({ fees }: Pick<WithdrawWay, 'fees'>): { readonly networkFee: Scaled; readonly beside: Scaled } | null {
  if (!fees.networkFee.known) return null;
  const [networkFee, beside] = [dec(fees.networkFee.value), fees.fee.known ? dec(fees.fee.value) : ZERO];
  return networkFee === null || beside === null || networkFee < ZERO || beside < ZERO ? null : { networkFee, beside };
}

/** Why no more may leave trading, as its exchange says it, for the sentence of a form: the two largest. The others stand on the page of the account. */
export function whyLess(all: readonly { readonly words: string }[] | undefined): { readonly because?: string } {
  const because = (all ?? [])
    .slice(0, 2)
    .map((one) => one.words)
    .join(' ');
  return because ? { because } : {};
}
/** What is known about taking money out of trading. */
export interface OutFacts {
  readonly coin: string;
  readonly exchange: string;
  /** What may leave, less what went out and has no answer yet. */
  readonly may: Scaled;
  /** Why it is no more (`whyLess`). */
  readonly because?: string;
  readonly way: WithdrawWay;
  /** Every way out that the exchange offers. */
  readonly ways: readonly WithdrawWay[];
  /** It is the first of the ways out that the exchange offers: that one carries the plain name. */
  readonly first: boolean;
  /** Their wallet shows what lies on that network. */
  readonly hidden: boolean;
  /** Some of the money stands behind open positions that share it, or nobody knows whether they do. */
  readonly held: boolean;
}
/** What is known about paying somebody out of the wallet. */
export interface PayFacts {
  readonly coin: string;
  readonly network: string;
  readonly chainId: number;
  /** It lies on the first network of this wallet: that one carries the plain name. */
  readonly first: boolean;
  readonly may: Scaled;
  readonly decimals: number;
  /** What is kept back for the network, where the network takes its fee in this very coin. Null: it takes another one. */
  readonly keeps: Scaled | null;
  readonly gas: { readonly coin: string; readonly has: Scaled };
  /** Our service hands it in and pays the network. */
  readonly byUs?: boolean;
}
/** What is known about putting money in. */
export interface InFacts {
  readonly coin: string;
  readonly exchange: string;
  readonly route: DoorIn;
  readonly network: string;
  readonly may: Scaled;
  readonly gas: { readonly coin: string; readonly has: Scaled };
  /** As in `PayFacts`. */
  readonly byUs?: boolean;
}
/** What is known about Spending. */
export interface TillFacts {
  /** The dollars that go in and out of it. */
  readonly coin: string;
  /** What may leave, less what went out and has no answer yet. Null: nobody says. */
  readonly may: Scaled | null;
  /** What is kept of a payment, in or out. Null: nobody says. */
  readonly fee: Scaled | null;
  /** Where it takes dollars in, and how many blocks later they can be spent. */
  readonly door: {
    readonly chainId: number;
    readonly network: string;
    readonly token: string;
    readonly decimals: number;
    readonly address: string;
    readonly blocks: number;
  };
  /** How long those blocks take, in seconds. Null: nobody here can say. */
  readonly takes: number | null;
  /** The seconds until what it pays out lies in the wallet. */
  readonly mined: number | null;
}
type Off = NonNullable<Way['off']>;

export const wayId = (from: 'trading' | 'wallet', coin: string): string =>
  from === 'trading' ? `trading-wallet-${coin}` : `wallet-trading-${coin}`;
export const plus = (a: number | null, b: number | null): number | null => (a === null || b === null ? null : a + b);
const UNSAID_FEE: Off = { words: 'What Spending takes for it isn’t known right now, so nothing can move.', until: null };

export const wayToSomebody = (coin: string): string => `trading-somebody-${coin}`;
export function wayOut({ coin, exchange, may, because, way, first, hidden }: OutFacts, somebody = false): Way {
  const cost = costOf(way);
  const fee = cost && str(add(cost.networkFee, cost.beside));
  const network = nameOf(way.chainId, way.network);
  return {
    id: `${somebody ? wayToSomebody(coin) : wayId('trading', coin)}${first ? '' : `-${way.id}`}`,
    from: 'trading',
    to: somebody ? 'somebody' : 'wallet',
    asset: coin,
    most: str(cut(may)),
    least: cost && str(add(add(cost.networkFee, cost.beside), CENT)),
    fee,
    feeWords: fee === null ? `${exchange} doesn’t say what it costs right now` : `${many(fee, coin)} to ${exchange}`,
    takes: way.arrivalSeconds,
    needs: ['code', 'signature'],
    legs: 1,
    off: fee === null ? { words: `${exchange} doesn’t say what it costs right now, so nothing can leave.`, until: null } : null,
    ...(network ? { network } : {}),
    ...(because ? { because } : {}),
    dangers: somebody
      ? dangersThere(coin, network)
      : hidden && network
        ? [`Your wallet app doesn’t show ${network}. The money is yours there, but the app won’t list it.`]
        : [],
  };
}
/** What our service sends for somebody: it pays the network, and it is there after two blocks. Every form and review reads it here. */
export const BY_US = { feeWords: 'We pay the network’s fee', takes: 10, weSend: true } as const;
export function wayTo({ coin, network, chainId, first, may, decimals, keeps, gas, byUs = false }: PayFacts): Way {
  return {
    id: `wallet-somebody-${coin}${first ? '' : `-${chainId}`}`,
    from: 'wallet',
    to: 'somebody',
    asset: coin,
    most: str(cut(may, decimals)),
    least: null,
    fee: str(keeps ?? ZERO),
    feeWords:
      keeps === null
        ? `The network’s own fee is paid in ${gas.coin}, from your wallet`
        : `Kept back for the network’s fee. What it doesn’t take stays in your wallet`,
    takes: null,
    ...(byUs ? BY_US : {}),
    needs: ['signature'],
    legs: 1,
    off:
      !byUs && gas.has <= ZERO
        ? { words: `Your wallet needs a little ${gas.coin} on ${network} first, to pay the network.`, until: null }
        : null,
    network,
    chainId,
    dangers: dangersThere(coin, network),
  };
}
export function wayIn({ coin, exchange, route, network, may, gas, byUs = false }: InFacts): Way {
  const least = route.minimum ?? null;
  return {
    id: wayId('wallet', coin),
    from: 'wallet',
    to: 'trading',
    asset: coin,
    most: str(cut(may)),
    least,
    fee: route.circle?.fee ?? '0',
    feeWords: byUs
      ? BY_US.feeWords
      : `${route.circle ? `${many(route.circle.fee, coin)} to Circle, which carries it over. ` : ''}The network’s own fee is paid in ${gas.coin}, from your wallet`,
    ...(byUs ? { weSend: BY_US.weSend } : {}),
    takes: route.arrivalSeconds ?? null,
    needs: ['signature'],
    legs: 1,
    off:
      !byUs && gas.has <= ZERO
        ? { words: `Your wallet needs a little ${gas.coin} on ${network} first, to pay the network.`, until: null }
        : null,
    network,
    dangers: [
      ...(least === null ? [] : [`${exchange} never credits less than ${many(least, coin)}, and it doesn’t come back.`]),
      ...(route.warning ? [route.warning] : []),
    ],
  };
}

/** Out of trading straight into Spending: a withdrawal to the address where Spending takes dollars in. */
export function outToSpending(out: OutFacts, till: TillFacts): Way | null {
  const way = out.ways.find((one) => one.chainId === till.door.chainId);
  if (!way) return null;
  const one = wayOut({ ...out, way, first: true, hidden: false });
  const fee = one.fee === null || till.fee === null ? null : str(add(dec(one.fee)!, till.fee));
  return {
    ...one,
    id: `trading-spending-${out.coin}`,
    to: 'spending',
    least: fee && str(add(dec(fee)!, CENT)),
    fee,
    takes: plus(one.takes, till.takes),
    off: one.off ?? (till.fee === null ? UNSAID_FEE : null),
  };
}
/** Out of the wallet into Spending. */
export function toSpending(facts: PayFacts, till: TillFacts): Way {
  const one = wayTo(facts);
  return {
    ...one,
    id: `wallet-spending-${facts.coin}`,
    to: 'spending',
    fee: till.fee === null ? null : str(till.fee),
    takes: till.takes,
    off: one.off ?? (till.fee === null ? UNSAID_FEE : null),
    dangers: [],
  };
}
/** Out of Spending: into the wallet, and from there on to trading if that is where it goes. */
export function fromSpending(till: TillFacts, onward: InFacts | null): Way {
  const { coin } = till;
  const least = onward?.route.minimum ?? null;
  const dry = onward && wayIn(onward).off;
  return {
    id: `spending-${onward ? 'trading' : 'wallet'}-${coin}`,
    from: 'spending',
    to: onward ? 'trading' : 'wallet',
    asset: coin,
    most: till.may === null ? null : str(cut(till.may)),
    least,
    // the bank pays out all of it
    fee: till.fee === null ? null : (onward?.route.circle?.fee ?? '0'),
    feeWords: onward ? wayIn(onward).feeWords : 'Spending takes nothing for it',
    takes: onward ? plus(till.mined, onward.route.arrivalSeconds ?? null) : till.mined,
    needs: ['signature'],
    legs: onward ? 2 : 1,
    off: till.fee === null ? UNSAID_FEE : dry,
    network: till.door.network,
    dangers: onward ? wayIn(onward).dangers : [],
  };
}

/** No answer yet, and that is no refusal: whoever offers a way tells the two apart. */
export const READING = 'Still being read. One moment.';
const empty = { amount: null, fee: null, arrives: null, takes: null, from: null, to: null, risk: null } as const;
export const stopped = (field: MoneyProblem['field'], words: string, way: Way | null = null): MoneyPreview => ({
  ...empty,
  way,
  problems: [{ field, words, weight: 'stops', ...(words === READING ? { reading: true as const } : {}) }],
});

/** A move this road doesn't take, in one sentence. */
export function notHere(draft: MoneyDraft): MoneyPreview | null {
  if (draft.do === 'send')
    return draft.from === 'spending' ? stopped('from', 'Money in Spending can’t be sent to somebody from here.') : null;
  return draft.from === draft.to ? stopped('to', 'Choose a different destination.') : null;
}

/** What a draft would do on a way that is known now. */
export function previewOf(
  draft: MoneyDraft,
  way: Way,
  {
    places,
    held = false,
    feels,
    decimals = PLACES,
  }: {
    readonly places: readonly Place[] | null;
    readonly held?: boolean;
    /** What the open trades feel then. Null: nobody can tell yet. */
    readonly feels?: ((out: Dec) => Behind | null) | undefined;
    readonly decimals?: number;
  },
): MoneyPreview {
  if (draft.asset !== way.asset)
    return stopped(
      'asset',
      draft.do === 'send'
        ? `Only ${way.asset} leaves ${PLACE[draft.from]}.`
        : `Only ${way.asset} goes between ${PLACE[draft.from]} and ${PLACE[draft.to]}.`,
      way,
    );
  const off: Off | null = way.off;
  if (off) return stopped('account', off.words, way);
  const [most, fee, least] = [dec(way.most), dec(way.fee), dec(way.least)];
  if (most === null || fee === null) return stopped('account', 'What may leave or what it costs isn’t known right now.', way);
  const asked = draft.amount === 'all' ? way.most : canonicalAmount(draft.amount);
  const amount = dec(asked);
  if (asked === null || amount === null || amount <= ZERO)
    return stopped('amount', draft.amount === 'all' ? `Nothing in ${PLACE[draft.from]} can leave now.` : 'How much?', way);
  if ((asked.split('.')[1] ?? '').length > decimals)
    return stopped('amount', `Enter up to ${decimals} decimal places for ${way.asset}.`, way);

  const problems: MoneyProblem[] = [];
  let keeps: string | null = null;
  const say = (words: string, weight: MoneyProblem['weight']) => problems.push({ field: 'amount', words, weight });
  if (compare(amount, most) > 0)
    say(`${many(str(most), way.asset)} may leave ${PLACE[draft.from]} now.${way.because ? ` ${way.because}` : ''}`, 'stops');
  else if (amount <= fee) say(`It has to be more than the fee of ${many(str(fee), way.asset)}.`, 'stops');
  else if ((draft.from === 'wallet' || (way.legs === 2 && way.to === 'trading')) && least !== null && amount < least)
    say(`The least is ${many(str(least), way.asset)}. Less than that is never credited and doesn’t come back.`, 'stops');
  else {
    const behind = held ? (feels?.(str(amount)) ?? null) : null;
    if (behind?.holds) keeps = behind.words;
    else if (held) say(behind?.words ?? 'Your open positions keep less money behind them, so the exchange may close them sooner.', 'warns');
    if (draft.from === 'trading' || draft.do === 'send') for (const danger of way.dangers) say(danger, 'warns');
  }
  const lands = amount > fee ? sub(amount, fee) : ZERO;
  const worth = (where: Where, by: Scaled) => {
    const place = places?.find((one) => one.where === where && one.read !== 'unknown');
    const before = PAR_ASSETS.has(way.asset) ? dec(place?.value) : null;
    if (before === null) return null;
    // a place stands in whole cents, and what is sent goes to the last digit: nobody is left with less than nothing by that
    const after = add(before, by);
    return { before: str(before), after: str(after < ZERO && after > -CENT ? ZERO : after) };
  };
  return {
    problems,
    way,
    amount: str(amount),
    fee: str(fee),
    arrives: str(lands),
    takes: way.takes,
    from: worth(draft.from, -amount),
    to: draft.do === 'send' ? null : worth(draft.to, lands),
    risk: null,
    ...(keeps === null ? {} : { keeps }),
  };
}
