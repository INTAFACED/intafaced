/** What this browser wrote down of a move, as the screens tell it: how far it is, where the money is this moment, and what it needs. */
import { withdrawalLate, type VenueDeposit, type VenueListedWithdrawal } from '@intafaced/contracts/protocol-venue-account';
import { dec, str, sub, ZERO } from '../../../../data/decimal';
import type { Time } from '../../../plug';
import type { Move, MoveStep } from '../../../plug/money';
import type { Entry } from './book';
import { UNANSWERED } from './send';
import { many } from './ways';

/** What the exchange lists of it. Undefined: not on the list, or the list wasn't read. */
export interface Seen {
  readonly out?: VenueListedWithdrawal | undefined;
  readonly in?: VenueDeposit | undefined;
}
export interface Row {
  readonly move: Move;
  /** The name the same move has on the list of what the exchange tells. Null: nobody can know it yet. */
  readonly listed: string | null;
}
type State = Move['state'];

function stateOf(one: Entry, seen: Seen): State {
  if (one.is === 'confirm' || one.is === 'sign') return 'needs you';
  if (one.is === 'over') return one.back ? 'came back' : 'stopped';
  if (one.is === 'asking') return 'asking';
  if (one.is === 'going') return 'moving';
  if (one.kind === 'withdraw') return seen.out?.status === 'done' ? 'arrived' : seen.out?.status === 'failed' ? 'came back' : 'moving';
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

export function rowOf(one: Entry, seen: Seen, now: Time): Row {
  const out = one.kind === 'withdraw';
  const state = stateOf(one, seen);
  const [here, there] = out ? (['trading', 'wallet'] as const) : (['wallet', 'trading'] as const);
  const name = { trading: 'trading', wallet: 'your wallet' };
  const what = many(one.amount, one.coin);
  const since = one.sentAt ?? one.at;
  const [tx, arrived] = [one.tx ?? seen.out?.txHash ?? null, seen.out?.arrivedAt ? Date.parse(seen.out.arrivedAt) : null];
  const mined = one.endedAt !== null || seen.in !== undefined;
  const late = state === 'moving' && one.is === 'left' && withdrawalLate(one.takes, new Date(since).toISOString(), now);

  const steps: (readonly [string, Time | null])[] = out
    ? [
        [one.confirmedAt === null ? 'You confirm that it’s you' : 'You confirmed it', one.confirmedAt],
        [one.sentAt === null ? 'Your wallet signs it' : 'Your wallet signed it', one.sentAt],
        [one.is === 'left' ? 'It left trading' : 'It leaves trading', one.sentAt],
        [`It ${state === 'arrived' ? 'arrived' : 'arrives'} in your wallet${one.network ? ` on ${one.network}` : ''}`, arrived],
      ]
    : [
        [one.is === 'left' ? 'Your wallet sent it' : 'Your wallet signs and sends it', one.sentAt],
        [mined ? 'The network confirmed it' : 'The network confirms it', one.endedAt],
        [
          state === 'not credited' ? 'Not credited' : `It ${state === 'arrived' ? 'arrived' : 'arrives'} in trading`,
          seen.in ? Date.parse(seen.in.seenAt) : null,
        ],
      ];
  const left = out ? 3 : mined ? 2 : 1;
  const behind =
    state === 'arrived'
      ? steps.length
      : one.is === 'left' || one.back
        ? left
        : out
          ? one.is === 'confirm' || one.confirmedAt === null
            ? 0
            : one.sentAt === null
              ? 1
              : 2
          : 0;
  const stands = `${what} is in ${name[here]}.`;
  const told: Record<State, Move['now']> = {
    'needs you': { where: here, words: `${stands} Nothing has left yet.` },
    moving:
      one.is === 'going'
        ? { where: here, words: out ? 'The exchange is being asked to send it.' : 'Your wallet is sending it.' }
        : { where: 'on its way', words: `On its way to ${name[there]}.${late ? ' It takes longer than usual. Don’t send it again.' : ''}` },
    asking: { where: 'not known', words: UNANSWERED },
    arrived: { where: there, words: `It is in ${name[there]}.` },
    'came back': { where: here, words: stands },
    stopped: { where: here, words: stands },
    'not credited': { where: 'outside', words: 'It lies at the exchange’s address and doesn’t come back.' },
  };
  const over = state === 'arrived' || state === 'came back' || state === 'stopped' || state === 'not credited';
  const amount = dec(one.amount) ?? ZERO;
  return {
    listed: out ? one.nonce && `withdrawal:${one.nonce}` : one.tx && `deposit:${one.tx}`,
    move: {
      id: one.id,
      kind: one.kind,
      words: `Moving ${what} to ${name[there]}${dec(one.fee) === ZERO ? '' : ` · ${many(one.fee, one.coin)} fee`}`,
      asset: one.coin,
      amount: one.amount,
      fee: one.fee,
      arrives: state === 'not credited' ? '0' : str(sub(amount, dec(one.fee) ?? ZERO)),
      from: { where: here },
      to: { where: there },
      startedAt: one.at,
      endedAt: over ? (arrived ?? one.endedAt ?? since) : null,
      state,
      late,
      now: told[state],
      steps: stepsOf(steps, behind, over),
      expected: state === 'moving' && one.is === 'left' && one.takes !== null ? since + one.takes * 1000 : null,
      needs: needsOf(one),
      problem: over || state === 'asking' ? one.why : null,
      canStop: state === 'needs you',
      proof: tx ? { words: one.network ? `On ${one.network}` : 'On the network', value: tx, link: seen.in?.explorerUrl ?? null } : null,
    },
  };
}
