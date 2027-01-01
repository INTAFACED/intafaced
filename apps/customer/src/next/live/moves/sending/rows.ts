/** What this browser wrote down of a move, as the screens tell it: how far it is, where the money is this moment, and what it needs. */
import type { VenueDeposit, VenueListedWithdrawal } from '@intafaced/contracts/protocol-venue-account';
import { dec, str, sub, ZERO } from '../../../../data/decimal';
import { carried } from '../../../base/carried';
import type { Time } from '../../../plug';
import type { Move, MoveStep, Where } from '../../../plug/money';
import type { Arrival } from '../../account';
import { isLate, lands, LATE } from '../../money/moves';
import { has, type Answer } from '../../store';
import { begun, type Entry } from './book';
import { UNANSWERED } from './send';
import { short } from './person';
import { many } from './ways';

/** What the exchange lists of it. Undefined: not on the list, or the list wasn't read. */
export interface Seen {
  readonly out?: VenueListedWithdrawal | undefined;
  readonly in?: Pick<VenueDeposit, 'status' | 'arrivesAt' | 'explorerUrl'> | undefined;
  readonly creditedAt?: Time;
  /** No list that would know it could be read, so nobody can say that it is late. */
  readonly unread?: boolean;
  /** Its list may say that it is there, and the place it went to doesn't show it yet. */
  readonly flying?: boolean;
  /** Its list is behind: one of its two places shows it already. */
  readonly landed?: boolean;
  /** The address it goes to is their own protected money: it changes its place, and nobody is paid. */
  readonly behind?: boolean;
}
/**
 * How far the exchange is with what the wallet paid in under this transaction. Two lists know it: the one of deposits on their way, and the
 * one of everything that came in. What stands on the second is there, also while the first can't be read or has let go of it.
 */
export function depositIn(
  tx: string | null,
  coming: Answer<readonly VenueDeposit[]>,
  came: Answer<readonly Arrival[]>,
): Pick<Seen, 'in' | 'unread' | 'creditedAt'> {
  if (tx === null) return {};
  const one = has(coming) ? coming.value.find((each) => each.txHash.toLowerCase() === tx) : undefined;
  if (one?.status === 'not_credited') return { in: one };
  const matches = has(came)
    ? came.value.filter((each) => each.kind === 'deposit' && each.arrivalId.toLowerCase().split(/[:/]/).includes(tx))
    : [];
  if (matches.length) {
    // A transaction can contain several deposits. Only a unique match can time this one.
    const there = matches.length === 1 ? matches[0] : matches.find((each) => each.arrivalId === one?.depositRef);
    return {
      in: { status: 'credited', explorerUrl: one?.explorerUrl ?? null },
      ...(there && !there.seenOnly ? { creditedAt: Date.parse(there.arrivedAt) } : {}),
    };
  }
  // The first list knows those on their way, the second those that landed. One that neither has is missing only once both were read.
  return { in: one, unread: one === undefined && !(has(coming) && has(came)) };
}
/** From where to where it goes in all, and where it lies until its next step. */
export function placesOf(one: Pick<Entry, 'kind' | 'into' | 'onward' | 'passed'>): { from: Where; to: Where; rests: Where } {
  if (one.kind === 'withdraw') return { from: 'trading', to: one.into === null ? 'wallet' : 'spending', rests: 'trading' };
  if (one.kind === 'payout') return { from: 'spending', to: one.onward ? 'trading' : 'wallet', rests: 'spending' };
  const from = one.onward ? 'spending' : 'wallet';
  return { from, to: one.kind === 'fill' ? 'spending' : 'trading', rests: 'wallet' };
}
export interface Row {
  readonly move: Move;
  /** The name the same move has on the list of what the exchange tells. Null: nobody can know it yet, or it isn't the exchange's. */
  readonly listed: string | null;
  /** The transaction it left the wallet in. Null: it didn't, or nobody knows it. */
  readonly tx: string | null;
  /** What came out of Spending and went on from the wallet: the names of its first half. */
  readonly first?: { readonly listed: string; readonly tx: string } | undefined;
}
/**
 * A payment is listed under other names on its way, and each holds its transaction: "wallet:0x12ab:0" on the network, "deposit:0x12ab"
 * while the exchange counts confirmations, "421614:0x12ab" once it is credited.
 */
export const isSame = (one: Row, id: string): boolean =>
  one.move.id === id ||
  [one, one.first].some((part) => part && (part.listed === id || (part.tx !== null && id.toLowerCase().split(/[:/]/).includes(part.tx))));
type State = Move['state'];
const PLACE: Record<Where, string> = {
  trading: 'trading',
  wallet: 'your wallet',
  spending: 'Spending',
  savings: 'savings',
  protected: 'protected money',
  ideas: 'your ideas and copies',
  orders: 'your wallet for orders',
};
const ASKS: Record<Entry['kind'], string> = {
  withdraw: 'the exchange',
  payout: 'the bank',
  deposit: 'the network',
  send: 'the network',
  fill: 'the network',
};
const IN_A_BLOCK = 'It is there. For a few more minutes the network could still undo it.';
const BY_WALLET = 'Your wallet is sending it.';
const ASKED: Record<Entry['kind'], string> = {
  withdraw: 'The exchange is being asked to send it.',
  payout: 'Spending is being asked to send it.',
  deposit: BY_WALLET,
  send: BY_WALLET,
  fill: BY_WALLET,
};

/**
 * Whether what is over still lies where it was. How it ended says so first. Without that it is one that nothing was asked for. `doubt` from before
 * that was written down says nothing of where it is.
 */
const isHere = ({ count, ended, doubt }: Entry): boolean => ended === 'never' || (ended === null && count === null && !doubt);
/** Of what is over and may not lie there: what is known of it. */
const ENDED: Readonly<Record<string, string>> = {
  once: 'It went out once, as the later one.',
  replaced: 'Another payment took its place.',
  unseen: 'The network doesn’t have it. Your wallet may, and then it can still go through.',
};

function stateOf(one: Entry, seen: Seen, busy: boolean): State {
  // the press that began it is still at work, and asks the wallet itself
  if (busy && one.is === 'sign') return 'moving';
  if (one.is === 'confirm' || one.is === 'sign') return 'needs you';
  if (one.is === 'over') return one.back ? 'came back' : 'stopped';
  if (one.is === 'asking') return 'asking';
  if (one.is === 'going') return 'moving';
  if (one.kind === 'withdraw' && seen.out?.status === 'failed') return 'came back';
  if (one.kind === 'withdraw' && one.into === null && seen.out?.status === 'done') return 'arrived';
  // Spending takes a while to let it be spent, and only then is it there
  if (one.kind !== 'deposit') return one.endedAt === null ? 'moving' : 'arrived';
  return seen.in?.status === 'credited' ? 'arrived' : seen.in?.status === 'not_credited' ? 'not credited' : 'moving';
}
function needsOf(one: Entry): Move['needs'] {
  if (one.is === 'sign') {
    const halfway = one.onward && one.passed !== null;
    const words = halfway
      ? 'It is in your wallet. Sign once more, and it goes on to trading.'
      : 'Your wallet signs it. Nothing has left yet.';
    return { what: 'signature', words: one.why ?? words, until: null };
  }
  if (one.is !== 'confirm') return null;
  if (one.code) return { what: 'code', words: one.why ?? 'Type the 6 digits from your authenticator app.', until: null };
  return { what: 'go on', words: one.why ?? 'Confirm that it’s you. Nothing has left yet.', until: null };
}

/** The steps in their order: `done` of them are behind, and the next one is where it stands. */
const stepsOf = (all: readonly (readonly [string, Time | null])[], done: number, failed: boolean): MoveStep[] =>
  all.map(([words, at], i) => ({
    words,
    state: i < done ? 'done' : i > done ? 'next' : failed ? 'failed' : 'now',
    at: i < done ? at : null,
  }));

function listedAs({ kind, nonce, tx, key }: Entry): string | null {
  if (kind === 'withdraw') return nonce && `withdrawal:${nonce}`;
  if (kind === 'payout') return `spending:${key}`;
  return kind === 'deposit' ? tx && `deposit:${tx}` : null;
}
export function rowOf(one: Entry, seen: Seen, now: Time, called: string | null = null, busy = false): Row {
  const listed = stateOf(one, seen, busy);
  // "Arrived" stands only beside a place that shows it: both come from one reading
  const state = listed === 'arrived' && seen.flying ? 'moving' : listed;
  const { passed } = one;
  const to = seen.behind ? null : one.to;
  const { from: start, rests: here, ...ends } = placesOf(one);
  const there: Where = seen.behind ? 'protected' : ends.to;
  const name = PLACE;
  const them = to === null ? '' : (called ?? short(to));
  const halfway = one.onward && passed !== null;
  const goal = to === null ? `in ${name[there]}` : `at ${called === null ? short(to) : `${called}’s address`}`;
  const what = many(one.amount, one.coin);
  const since = one.sentAt ?? one.at;
  const tx = one.tx ?? seen.out?.txHash ?? null;
  const arrived = one.into === null && seen.out?.arrivedAt ? Date.parse(seen.out.arrivedAt) : one.endedAt;
  // For a deposit, endedAt records when this browser noticed the payment. Neither that nor first detection is a block time.
  const credit = one.kind === 'deposit' && state === 'arrived' ? seen.creditedAt : undefined;
  /** In a block that can still be taken back: nobody is told yet that it arrived. */
  const isShallow = one.kind === 'send' && passed !== null && one.endedAt === null;
  const mined = one.endedAt !== null || seen.in !== undefined || (one.kind === 'fill' && passed !== null);
  const due = seen.in?.arrivesAt ? Date.parse(seen.in.arrivesAt) : null;
  const late = listed === 'moving' && one.is === 'left' && !isShallow && !seen.unread && isLate(due, one.takes, since, now);
  const unread = state === 'moving' && seen.unread && now >= since + (one.takes ?? 0) * 1000;

  // not everybody is asked who they are: it is a step only for those who were
  const asked = one.is === 'confirm' || one.confirmedAt !== null;
  const proof = [one.confirmedAt === null ? 'You confirm that it’s you' : 'You confirmed it', one.confirmedAt] as const;
  type Step = readonly [string, Time | null];
  const pays: Step = [one.is === 'left' ? 'Your wallet sent it' : 'Your wallet signs and sends it', one.sentAt];
  const raised: Step[] =
    one.raisedAt === null || !one.gas?.most
      ? []
      : [[`You raised the network’s fee to at most ${many(one.gas.most, one.gas.coin)}`, one.raisedAt]];
  const comes = (at: Time | null, words = ''): Step => [`It ${state === 'arrived' ? 'arrived' : 'arrives'} ${goal}${words}`, at];
  const on = one.network ? ` on ${one.network}` : '';
  const signs = (is: boolean): Step => [is ? 'Your wallet signed it' : 'Your wallet signs it', one.sentAt];
  const steps: Step[] =
    one.kind === 'withdraw'
      ? [
          ...(asked ? [proof] : []),
          signs(one.sentAt !== null),
          [one.is === 'left' ? 'It left trading' : 'It leaves trading', one.sentAt],
          ...(one.into === null ? [] : [['The network confirms it', passed?.at ?? null] as const]),
          comes(arrived, one.into === null ? on : ''),
        ]
      : one.kind === 'payout'
        ? [
            ...(asked ? [proof] : []),
            signs(one.signature !== null),
            [one.is === 'left' ? 'It left Spending' : 'It leaves Spending', one.sentAt],
            ...(one.onward
              ? ([
                  ['It arrives in your wallet', null],
                  ['Your wallet signs once more', null],
                  ['It arrives in trading', null],
                ] as const)
              : [comes(one.endedAt, on)]),
          ]
        : one.kind === 'send'
          ? [
              pays,
              ...raised,
              ...(passed
                ? ([
                    [`It arrived ${goal}${on}`, passed.at],
                    [one.endedAt === null ? 'After that the network can’t undo it' : 'The network can’t undo it any more', one.endedAt],
                  ] as const)
                : [comes(one.endedAt, on)]),
            ]
          : [
              ...(halfway ? [['It left Spending and arrived in your wallet', passed.at] as const] : []),
              pays,
              ...raised,
              [mined ? 'The network confirmed it' : 'The network confirms it', one.kind === 'fill' ? (passed?.at ?? null) : null],
              state === 'not credited' ? ['Not credited', null] : comes(one.kind === 'fill' ? one.endedAt : (credit ?? null)),
            ];
  /** How many steps are behind it once it has left the place where it began, and how many before that. */
  const before = (asked ? (one.is === 'confirm' ? 0 : 1) : 0) + (one.sentAt === null ? 0 : 1);
  const left =
    one.kind === 'withdraw'
      ? (asked ? 3 : 2) + (one.into !== null && passed !== null ? 1 : 0)
      : one.kind === 'payout'
        ? asked
          ? 3
          : 2
        : (halfway ? 1 : 0) + raised.length + ((one.kind === 'send' ? passed !== null : mined) ? 2 : 1);
  const behind =
    state === 'arrived'
      ? steps.length
      : one.is === 'left' || one.back
        ? left
        : one.kind === 'withdraw' || one.kind === 'payout'
          ? before
          : halfway
            ? 1
            : 0;
  const stands = `${what} is in ${name[here]}.`;
  const told: Record<State, Move['now']> = {
    'needs you': { where: here, words: halfway ? stands : `${stands} Nothing has left yet.` },
    moving:
      one.is === 'going'
        ? { where: here, words: ASKED[one.kind] }
        : one.is === 'sign'
          ? { where: here, words: 'Your wallet is asked to sign it.' }
          : {
              where: 'on its way',
              words: isShallow
                ? IN_A_BLOCK
                : late
                  ? LATE
                  : due === null
                    ? `On its way to ${to === null ? name[there] : them}.`
                    : lands(due, now),
            },
    asking: { where: 'not known', words: UNANSWERED.replace('the exchange', ASKS[one.kind]) },
    arrived:
      to === null
        ? { where: there, words: `It is in ${name[there]}.` }
        : { where: 'somebody', words: `It arrived at ${called === null ? 'the address you sent it to' : `${called}’s address`}.` },
    'came back': { where: here, words: stands },
    stopped: isHere(one)
      ? { where: here, words: stands }
      : {
          where: 'not known',
          words:
            ENDED[one.ended ?? (one.doubt ? 'not known' : one.tx === null ? 'replaced' : 'once')] ?? 'Nobody can say what became of it.',
        },
    'not credited': { where: 'outside', words: 'It lies at the exchange’s address and doesn’t come back.' },
  };
  const over = state === 'arrived' || state === 'came back' || state === 'stopped' || state === 'not credited';
  const amount = dec(one.amount) ?? ZERO;
  // a list says it in one line, so that line never says "moving" of what is over or still waits for them, or that something went where it didn't
  const verb =
    state === 'not credited'
      ? 'Not credited:'
      : state === 'stopped' || state === 'came back'
        ? `Not ${to === null ? 'moved' : 'sent'}:`
        : state === 'arrived'
          ? to === null
            ? 'Moved'
            : 'Sent'
          : state === 'needs you'
            ? `Not ${to === null ? 'moved' : 'sent'} yet:`
            : to === null
              ? 'Moving'
              : 'Sending';
  const isBack = state === 'stopped' || state === 'came back';
  // of a network's own coin it is only what was kept back: the network takes less, and its receipt says how much (`listed.ts`)
  const atMost = one.kind === 'send' && one.door?.token === null && dec(one.fee) !== ZERO && !isBack;
  const costs = dec(one.fee) === ZERO || isBack || atMost ? '' : ` · ${many(one.fee, one.coin)} fee`;
  // called by what arrives, as on every screen
  const arrives = state === 'not credited' ? '0' : str(sub(amount, dec(one.fee) ?? ZERO));
  const words = `${verb} ${many(carried({ amount: one.amount, arrives, state }), one.coin)} to ${to === null ? name[there] : them}${costs}`;
  return {
    listed: listedAs(one),
    tx: one.tx,
    ...(halfway ? { first: { listed: `spending:${one.key}`, tx: passed.tx } } : {}),
    move: {
      id: one.id,
      kind:
        to !== null
          ? 'send'
          : seen.behind || start === 'spending' || there === 'spending'
            ? 'move'
            : start === 'trading'
              ? 'withdraw'
              : 'deposit',
      words,
      asset: one.coin,
      amount: one.amount,
      fee: one.fee,
      arrives,
      ...(atMost ? { atMost } : {}),
      ...(one.by === null ? {} : { weSend: true as const }),
      from: { where: start },
      to: to === null ? { where: there } : { where: 'somebody', address: to, name: called },
      startedAt: one.at,
      endedAt: over ? (credit ?? arrived ?? since) : null,
      state,
      late,
      ...(state === 'moving' && seen.landed ? { landed: true as const } : {}),
      ...(unread ? { unread } : {}),
      ...(one.key.startsWith('pay-yourself:rule:') ? { payday: one.key } : {}),
      now: told[state],
      steps: stepsOf(steps, behind, over),
      expected:
        state !== 'moving' || one.is !== 'left' || seen.unread || isShallow
          ? null
          : (due ?? (one.takes === null ? null : since + one.takes * 1000)),
      ...(state === 'moving' && isShallow ? { inBlock: true } : {}),
      needs: state === 'needs you' ? needsOf(one) : null,
      problem: over || state === 'asking' ? one.why : null,
      canStop: state === 'needs you' && !begun(one),
      ...(one.raise && one.gas && !over ? { raise: { asset: one.gas.coin, most: one.raise.most } } : {}),
      proof: tx ? { words: one.network ? `On ${one.network}` : 'On the network', value: tx, link: seen.in?.explorerUrl ?? null } : null,
    },
  };
}
