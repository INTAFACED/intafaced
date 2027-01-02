/** What a move of money comes to, written once: who got how much, and what it cost them. Its page, the lists and the way there all read these words. */
import { bankAmount } from '../../base/bank-amount.ts';
import { savingsMoved } from '../../base/activity-amounts.ts';
import { carried } from '../../base/carried.ts';
import { MAY_BE_UNDONE } from '../../get-paid/words.ts';
import { thereSays } from '../../get-paid/there.ts';
import { cmp, isZero } from '../../base/dec.ts';
import { A_LINK, YOUR_LINK } from '../../base/pay-link-names.ts';
import type { Dec } from '../../plug.ts';
import type { End, Move, MoneyPreview, Way } from '../../plug/money.ts';
import { arrived, exact } from './cents.ts';
import { costs } from './cents-of.ts';
import { day, hour, plain, when } from './kit.tsx';
import { many } from './figure.ts';

export interface Outcome {
  /** What the figure is: "Mara received", "Should arrive in your wallet". */
  lead: string;
  /** Never an amount that left where one that arrived is meant. */
  figure: string;
  /** What left and what of it was the fee: "You paid $25.00, including the $1.00 fee". */
  under: string;
  /** The whole of it in one line, for a list. */
  line: string;
  /** What stands under that line, where one of them would be cut on a phone. */
  from?: string;
}

export const short = (a: string): string => (a.length > 14 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a);
export const sumIn = (asset: string, x: Dec): string => (asset === 'USDC' ? exact(x) : `${many(x, 8)} ${asset}`);
const inCents = (asset: string, x: Dec): string => sumIn(asset, savingsMoved(x));
/** The same to its last digit, where an amount stands for itself: what a network took goes down to the smallest piece of its coin. */
const wholeIn = (asset: string, x: Dec): string => (asset === 'USDC' ? exact(x) : arrived({ amount: x, asset }));
const AT = {
  trading: 'trading',
  wallet: 'your wallet',
  spending: 'Spending',
  protected: 'protected money',
  ideas: 'your ideas and copies',
  orders: 'your wallet for orders',
  savings: 'your savings',
} as const;
/** An end as it stands in the middle of a sentence. */
export const endWords = (e: End): string =>
  e.where === 'somebody' || e.where === 'outside'
    ? e.name === YOUR_LINK || e.name === A_LINK
      ? e.name.toLowerCase()
      : (e.name ?? (e.address ? short(e.address) : 'an outside address'))
    : AT[e.where];
const big = (w: string): string => (w.startsWith('0x') ? w : w.charAt(0).toUpperCase() + w.slice(1));

/** "including the $1.00 fee". A wallet pays its network in that network's own coin, which no amount here holds. */
const ownFee = (m: Move): boolean => m.from.where === 'wallet' && !m.weSend;
function feeWords(m: Move): string {
  if (m.fee === null) return ', the fee isn’t known yet';
  const beside = m.also ? ` and a ${wholeIn(m.also.asset, m.also.amount)} fee` : '';
  if (m.atMost && !isZero(m.fee)) return `, including a fee of at most ${sumIn(m.asset, m.fee)}`;
  if (!isZero(m.fee)) return `, including the ${sumIn(m.asset, m.fee)} fee${beside}`;
  return beside || (ownFee(m) ? ' and the network’s own fee' : ', no fee');
}
/** ", after the $1.00 fee". Nothing where none comes off, or nobody knows it. */
export const afterFee = (m: Move): string =>
  m.fee === null || isZero(m.fee)
    ? ''
    : m.atMost
      ? `, after a fee of at most ${sumIn(m.asset, m.fee)}`
      : `, after the ${sumIn(m.asset, m.fee)} fee`;
/** A ceiling never stands there as what was paid. */
const most = (m: Move): string => (m.atMost ? ' at most' : '');
/** The same as a figure in a list of facts. It is never "None" where a network was paid. */
export const feeOf = (m: Move): string =>
  m.fee === null
    ? 'Not known'
    : [...(isZero(m.fee) ? [] : [wholeIn(m.asset, m.fee) + most(m)]), ...(m.also ? [wholeIn(m.also.asset, m.also.amount)] : [])].join(
        ' and ',
      ) || (ownFee(m) ? 'The network’s own' : 'None');

/** The wallet pays its network for this one, beside whatever comes off the amount. So it is never "free", unless we send it. */
export const paysNetwork = (w: Pick<Way, 'from' | 'legs' | 'weSend'>): boolean => !w.weSend && (w.from === 'wallet' || w.legs === 2);
/** The same before it leaves: what comes off the amount, and what the network takes beside it, as far as anybody knows by then. */
export function feeAhead({ fee, gas, way }: Pick<MoneyPreview, 'fee' | 'gas' | 'way'>): string {
  if (fee === null || !way) return 'Not known';
  const inside = isZero(fee) ? null : sumIn(way.asset, fee);
  if (!paysNetwork(way)) return inside ?? 'None';
  // a wallet that sends its network's own coin keeps back more of it than the network takes
  if (gas?.asset === way.asset) return `${inside ?? sumIn(gas.asset, gas.amount)} at most`;
  const { amount, worth } = gas?.most ?? gas ?? { amount: '0', worth: null };
  const upTo = gas?.most ? 'at most' : 'about';
  const network = !gas
    ? 'the network’s own'
    : worth === null
      ? `${upTo} ${sumIn(gas.asset, amount)}`
      : cmp(worth, '0.01') < 0
        ? 'less than $0.01'
        : `${upTo} ${costs(worth)}`;
  return inside ? `${inside} and ${network}` : big(network);
}

/** The place it lies in this moment, which isn't always the one it began in: half of a move in two steps may be over. Null: it is travelling, or nobody knows. */
const liesIn = (m: Move): string | null => (m.now.where in AT ? AT[m.now.where as keyof typeof AT] : null);
/** Whether what was sent is out of their hands. While a wallet is still asked to sign, nothing is, however far along its state sounds. */
export const hasLeft = (m: Move): boolean =>
  m.state === 'arrived' || m.state === 'not credited' || (m.state === 'moving' && liesIn(m) === null);

/** What the other side gets, in its own money. Null: nobody knows it. */
export const deliveryOf = (m: Move, inWords = sumIn): string | null =>
  m.bankDelivery ? bankAmount(m.bankDelivery.currency, m.bankDelivery.minor) : m.arrives === null ? null : inWords(m.asset, m.arrives);

/** The exchange keeps its quote even on a failed withdrawal. A wallet can still have paid the network separately. */
type MoveAmount = readonly [name: string, value: string | null, arrival?: true];
export function moveAmounts(m: Move): MoveAmount[] {
  const facts: MoveAmount[] = [];
  if (m.state === 'came back' || m.state === 'stopped') {
    facts.push(['Amount', wholeIn(m.asset, m.amount)]);
    if (m.also) facts.push(['Fee', wholeIn(m.also.asset, m.also.amount)]);
    else if (m.from.where === 'trading' && m.now.where === 'trading') facts.push(['Fee', 'None']);
    else if (m.state === 'came back' && m.now.where === 'wallet') facts.push(['Fee', m.weSend ? 'None' : 'The network’s own']);
    return facts;
  }
  if (m.from.where !== 'outside')
    facts.push([hasLeft(m) ? 'Left' : 'Leaves', wholeIn(m.asset, m.left ?? m.amount) + most(m)], ['Fee', feeOf(m)]);
  const isThere = m.state === 'arrived' || m.inBlock === true,
    // What a bank delivers out of Spending is in no block, and the bank says when it arrived.
    byBank = m.from.where === 'spending' && m.to.where === 'outside',
    name =
      m.kind === 'send' && isThere && !byBank
        ? thereSays(m.state === 'arrived' && !m.inBlock)
        : isThere
          ? 'Arrived'
          : m.state === 'not credited'
            ? 'Credited'
            : 'Arrives';
  facts.push([name, deliveryOf(m, wholeIn), true]);
  return facts;
}

export function outcomeOf(m: Move): Outcome {
  const out = m.to.where === 'somebody' || m.to.where === 'outside',
    to = m.elsewhere ? 'another account of yours' : endWords(m.to),
    link = m.to.where === 'somebody' && m.to.name === YOUR_LINK,
    there = `${out && !link ? 'at' : 'in'} ${to}`,
    from = endWords(m.from),
    left = sumIn(m.asset, m.amount),
    upTo = m.atMost ? `at most ${left}` : left,
    got = deliveryOf(m),
    sum = sumIn(m.asset, carried(m)),
    /** The same three in a list: there a savings move stands in cents, as in Activity. */
    inList = m.asset === 'USDC' && (m.from.where === 'savings' || m.to.where === 'savings') ? inCents : sumIn,
    listLeft = inList(m.asset, m.amount),
    listGot = deliveryOf(m, inList),
    listSum = inList(m.asset, carried(m)),
    sentFrom = m.from.where === 'outside' ? 'Sent to you' : `Left ${from}`,
    /** Somebody else is paid. Between two places of their own it only leaves one of them. */
    paid = (m.to.where === 'somebody' || (m.to.where === 'outside' && m.to.name !== undefined)) && !link,
    /** Somebody they know by name, or a link: whom it came from says more than where it lies. */
    whose = m.kind === 'receive' && m.from.where === 'outside' && m.from.name !== undefined,
    gone = m.forFees
      ? `For network fees, from ${from}`
      : m.kind === 'receive'
        ? `From ${from}`
        : `${paid ? `You paid ${upTo}` : `${big(upTo)} left ${from}`}${feeWords(m)}`,
    should =
      got === null
        ? 'Received amount not known yet'
        : `${paid ? `${big(to)} should receive ${got}` : `${got} should arrive`}${afterFee(m)}`,
    /** Before it leaves: what will, and what of it is the fee. Halfway through two steps it left its first place already. */
    goes =
      got === null
        ? should
        : m.now.where === m.from.where
          ? `${paid ? `You pay ${upTo}` : `${big(upTo)} leaves ${from}`}${feeWords(m)}`
          : gone;
  switch (m.state) {
    case 'arrived':
      // It is there, but nobody told how much of it: then the figure is what left, and says so.
      if (got === null)
        return { lead: sentFrom, figure: left, under: `Arrived. Received amount unknown`, line: `${listLeft} to ${to}, arrived` };
      return paid
        ? { lead: `${big(to)} received`, figure: got, under: gone, line: `${big(to)} received ${listGot}` }
        : {
            lead: `Arrived ${there}`,
            figure: got,
            under: gone,
            ...(m.forFees ? { from: `From ${from}` } : {}),
            line: m.forFees ? `${listGot} for network fees` : whose ? `${listGot} from ${from}` : `${listGot} arrived ${there}`,
          };
    case 'moving':
      if (got === null)
        return { lead: hasLeft(m) ? sentFrom : `Leaving ${liesIn(m)}`, figure: left, under: should, line: `${listLeft} to ${to}` };
      return {
        lead: m.inBlock
          ? paid
            ? `${big(to)} received`
            : `Arrived ${there}`
          : paid
            ? `${big(to)} should receive`
            : `Should arrive ${there}`,
        figure: got,
        under: hasLeft(m) ? gone : goes,
        line: m.inBlock && paid ? `${big(to)} received ${listGot}` : `${listGot} to ${to}`,
      };
    case 'asking':
      return { lead: 'Unconfirmed', figure: sum, under: `If it went through: ${should}`, line: `${listSum} to ${to}, no answer yet` };
    case 'needs you':
      return { lead: 'Waits for you', figure: sum, under: goes, line: `${listSum} to ${to}` };
    case 'came back':
    case 'stopped':
      if (m.returned === 'undone')
        return { lead: `Back in ${from}`, figure: left, under: m.now.words.replace(/\.$/, ''), line: `${listLeft} for ${to} came back` };
      if (m.returned)
        return {
          lead: m.kind === 'receive' ? 'Taken back' : `${big(to)} gave it back`,
          figure: left,
          under: m.now.words.replace(/\.$/, ''),
          line: m.kind === 'receive' ? `${listLeft} was taken back` : `${listLeft} back from ${to}`,
        };
      return {
        lead: m.now.where === 'not known' ? 'It didn’t go through' : `Still in ${liesIn(m) ?? from}`,
        // all of it lies there, also what the fee would have been
        figure: left,
        under: paid ? `${big(to)} received nothing` : `Nothing arrived ${there}`,
        line: `Not ${paid ? 'sent' : 'moved'}: ${listSum} to ${to}`,
      };
    default:
      return { lead: 'Not credited', figure: left, under: 'Nothing arrived in trading', line: `Not credited: ${listLeft}` };
  }
}

// A completed move stays off the open list even while its receipt has no time of credit.
export function whenEnded(m: Move): string {
  const at = m.state === 'arrived' && m.to.where === 'trading' ? m.steps.at(-1)?.at : m.endedAt;
  return at === undefined || at === null ? '' : when(at);
}

/** The one time that counts for a move that is on its way: when it should be there, as a clock says it. */
export function dueWords(m: Move, now = Date.now()): string {
  if (m.late) return 'Delayed. Don’t send it again';
  if (m.state === 'asking') return 'Unconfirmed. Don’t send it again';
  if (!hasLeft(m)) return plain(m.now.words);
  if (m.unread) return 'Checking arrival…';
  if (m.inBlock) return `${thereSays(false)}. ${MAY_BE_UNDONE}`;
  if (m.expected === null) return 'Arrival time unknown';
  const same = new Date(m.expected).toDateString() === new Date(now).toDateString();
  return m.expected <= now ? 'Should be there any moment' : `Should arrive ${same ? 'at' : `on ${day(m.expected)},`} ${hour(m.expected)}`;
}
