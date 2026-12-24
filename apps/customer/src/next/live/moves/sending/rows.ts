/** What this browser wrote down of a move, as the screens tell it: how far it is, where the money is this moment, and what it needs. */
import type { VenueDeposit, VenueListedWithdrawal } from '@intafaced/contracts/protocol-venue-account';
import { dec, str, sub, ZERO } from '../../../../data/decimal';
import type { Time } from '../../../plug';
import type { Move, MoveStep } from '../../../plug/money';
import { isLate, lands, LATE } from '../../money/moves';
import type { Entry } from './book';
import { UNANSWERED } from './send';
import { short } from './person';
import { many } from './ways';

/** What the exchange lists of it. Undefined: not on the list, or the list wasn't read. */
export interface Seen {
  readonly out?: VenueListedWithdrawal | undefined;
  readonly in?: VenueDeposit | undefined;
}
export interface Row {
  readonly move: Move;
  /** The name the same move has on the list of what the exchange tells. Null: nobody can know it yet, or it isn't the exchange's. */
  readonly listed: string | null;
  /** The transaction it left the wallet in. Null: it didn't, or nobody knows it. */
  readonly tx: string | null;
}
/**
 * A payment is listed under other names on its way, and each holds its transaction: "wallet:0x12ab:0" on the network, "deposit:0x12ab"
 * while the exchange counts confirmations, "421614:0x12ab" once it is credited.
 */
export const isSame = (one: Row, id: string): boolean =>
  one.move.id === id || one.listed === id || (one.tx !== null && id.toLowerCase().split(/[:/]/).includes(one.tx));
type State = Move['state'];

function stateOf(one: Entry, seen: Seen): State {
  if (one.is === 'confirm' || one.is === 'sign') return 'needs you';
  if (one.is === 'over') return one.back ? 'came back' : 'stopped';
  if (one.is === 'asking') return 'asking';
  if (one.is === 'going') return 'moving';
  if (one.kind === 'withdraw') return seen.out?.status === 'done' ? 'arrived' : seen.out?.status === 'failed' ? 'came back' : 'moving';
  if (one.kind === 'send') return one.endedAt === null ? 'moving' : 'arrived';
  return seen.in?.status === 'credited' ? 'arrived' : seen.in?.status === 'not_credited' ? 'not credited' : 'moving';
}
function needsOf(one: Entry): Move['needs'] {
  if (one.is === 'sign') return { what: 'signature', words: one.why ?? 'Your wallet signs it. Nothing has left yet.', until: null };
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

export function rowOf(one: Entry, seen: Seen, now: Time, called: string | null = null): Row {
  const out = one.kind === 'withdraw';
  const state = stateOf(one, seen);
  const { to } = one;
  const [here, there] = out ? (['trading', 'wallet'] as const) : (['wallet', 'trading'] as const);
  const name = { trading: 'trading', wallet: 'your wallet' };
  const them = to === null ? '' : (called ?? short(to));
  const goal = to === null ? `in ${name[there]}` : `at ${called === null ? short(to) : `${called}’s address`}`;
  const what = many(one.amount, one.coin);
  const since = one.sentAt ?? one.at;
  const [tx, arrived] = [one.tx ?? seen.out?.txHash ?? null, seen.out?.arrivedAt ? Date.parse(seen.out.arrivedAt) : null];
  const mined = one.endedAt !== null || seen.in !== undefined;
  const due = seen.in?.arrivesAt ? Date.parse(seen.in.arrivesAt) : null;
  const late = state === 'moving' && one.is === 'left' && isLate(due, one.takes, since, now);

  // not everybody is asked who they are: it is a step only for those who were
  const asked = one.is === 'confirm' || one.confirmedAt !== null;
  const proof = [one.confirmedAt === null ? 'You confirm that it’s you' : 'You confirmed it', one.confirmedAt] as const;
  const steps: (readonly [string, Time | null])[] = out
    ? [
        ...(asked ? [proof] : []),
        [one.sentAt === null ? 'Your wallet signs it' : 'Your wallet signed it', one.sentAt],
        [one.is === 'left' ? 'It left trading' : 'It leaves trading', one.sentAt],
        [`It ${state === 'arrived' ? 'arrived' : 'arrives'} ${goal}${one.network ? ` on ${one.network}` : ''}`, arrived],
      ]
    : one.kind === 'send'
      ? [
          [one.is === 'left' ? 'Your wallet sent it' : 'Your wallet signs and sends it', one.sentAt],
          [`It ${state === 'arrived' ? 'arrived' : 'arrives'} ${goal}${one.network ? ` on ${one.network}` : ''}`, one.endedAt],
        ]
      : [
          [one.is === 'left' ? 'Your wallet sent it' : 'Your wallet signs and sends it', one.sentAt],
          [mined ? 'The network confirmed it' : 'The network confirms it', one.endedAt],
          [
            state === 'not credited' ? 'Not credited' : `It ${state === 'arrived' ? 'arrived' : 'arrives'} in trading`,
            seen.in ? Date.parse(seen.in.seenAt) : null,
          ],
        ];
  const left = out ? (asked ? 3 : 2) : mined && one.kind === 'deposit' ? 2 : 1;
  const behind =
    state === 'arrived'
      ? steps.length
      : one.is === 'left' || one.back
        ? left
        : out
          ? one.is === 'confirm'
            ? 0
            : (asked ? 1 : 0) + (one.sentAt === null ? 0 : 1)
          : 0;
  const stands = `${what} is in ${name[here]}.`;
  const told: Record<State, Move['now']> = {
    'needs you': { where: here, words: `${stands} Nothing has left yet.` },
    moving:
      one.is === 'going'
        ? { where: here, words: out ? 'The exchange is being asked to send it.' : 'Your wallet is sending it.' }
        : {
            where: 'on its way',
            words: late ? LATE : due === null ? `On its way to ${to === null ? name[there] : them}.` : lands(due, now),
          },
    asking: { where: 'not known', words: UNANSWERED },
    arrived:
      to === null
        ? { where: there, words: `It is in ${name[there]}.` }
        : { where: 'somebody', words: `It arrived at ${called === null ? 'the address you sent it to' : `${called}’s address`}.` },
    'came back': { where: here, words: stands },
    stopped: { where: here, words: stands },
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
  const costs = dec(one.fee) === ZERO || state === 'stopped' || state === 'came back' ? '' : ` · ${many(one.fee, one.coin)} fee`;
  const words = `${verb} ${what} to ${to === null ? name[there] : them}${costs}`;
  return {
    listed: out ? one.nonce && `withdrawal:${one.nonce}` : one.kind === 'deposit' ? one.tx && `deposit:${one.tx}` : null,
    tx: one.tx,
    move: {
      id: one.id,
      kind: to === null ? one.kind : 'send',
      words,
      asset: one.coin,
      amount: one.amount,
      fee: one.fee,
      arrives: state === 'not credited' ? '0' : str(sub(amount, dec(one.fee) ?? ZERO)),
      from: { where: here },
      to: to === null ? { where: there } : { where: 'somebody', address: to, name: called },
      startedAt: one.at,
      endedAt: over ? (arrived ?? one.endedAt ?? since) : null,
      state,
      late,
      now: told[state],
      steps: stepsOf(steps, behind, over),
      expected: state !== 'moving' || one.is !== 'left' ? null : (due ?? (one.takes === null ? null : since + one.takes * 1000)),
      needs: needsOf(one),
      problem: over || state === 'asking' ? one.why : null,
      canStop: state === 'needs you',
      proof: tx ? { words: one.network ? `On ${one.network}` : 'On the network', value: tx, link: seen.in?.explorerUrl ?? null } : null,
    },
  };
}
