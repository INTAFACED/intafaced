/** One move of money as the screens tell it: how far it is, where the money is this moment, and who it went to. */
import { withdrawalLate } from '@intafaced/contracts/protocol-venue-account';
import { add, dec, str, sub, ZERO, type Scaled } from '../../../data/decimal';
import type { Time } from '../../plug';
import type { End, Move, MoveStep, Somebody, Where } from '../../plug/money';
import type { Moved } from './moved';

export const PLACE: Record<Where, string> = { trading: 'your trading account', wallet: 'your wallet', spending: 'Spending' };
const HOLDS: Record<Where, string> = { trading: 'In your trading account.', wallet: 'In your wallet.', spending: 'In Spending.' };
const size = (one: Scaled) => (one < ZERO ? -one : one);
const time = (one: string | null | undefined): Time | null => (one ? Date.parse(one) : null);

function ends(one: Moved): { from: End; to: End } {
  if (one.kind === 'own' && one.to !== null) {
    const out = one.legs.find((leg) => leg.amount < ZERO && leg.where !== one.to);
    // nothing has left yet: it still lies in the place that the row names
    const still = one.where !== one.to ? one.where : null;
    return { from: { where: out?.where ?? still ?? 'wallet' }, to: { where: one.to } };
  }
  if (one.kind === 'in') return { from: { where: 'outside', address: one.other }, to: { where: one.where ?? 'wallet' } };
  const lost = one.row && 'landing' in one.row;
  const from: End = { where: lost ? 'wallet' : (one.where ?? 'wallet') };
  return {
    from,
    to: lost || one.other === null ? { where: 'outside', address: one.other } : { where: 'somebody', address: one.other, name: null },
  };
}

const step = (words: string, at: Time | null, state?: MoveStep['state']): MoveStep => ({
  words,
  at,
  state: state ?? (at === null ? 'next' : 'done'),
});

export function moveOf(one: Moved, now: Time): Move {
  const { from, to } = ends(one);
  const [left, landing, spending] = [
    one.row && 'left' in one.row ? one.row.left : null,
    one.row && 'landing' in one.row ? one.row.landing : null,
    one.row && 'spending' in one.row ? one.row.spending : null,
  ];
  // a withdrawal's own row says what it costs, also while nobody knows whether it went through
  const taken = left?.networkFee.known
    ? add(dec(left.networkFee.value) ?? ZERO, left.fee.known ? (dec(left.fee.value) ?? ZERO) : ZERO)
    : ZERO;
  // what hasn't left Spending yet has cost nothing so far, but will
  const waits = spending !== null && one.legs.length === 0;
  const kept = waits ? dec(spending.partnerFee) : one.fee && one.fee.asset === one.asset ? one.fee.amount : ZERO;
  const inside = left ? taken : (kept ?? ZERO);
  const unsaid = one.unsaid !== undefined || kept === null || (left !== null && !left.networkFee.known);
  // what a list tells of a move between two places is what arrived, and of one to somebody else what left
  const told = size(dec(one.amount) ?? ZERO);
  const gross = left ? add(dec(left.amount) ?? ZERO, left.fee.known ? (dec(left.fee.value) ?? ZERO) : ZERO) : add(told, inside);

  const usual = left?.arrivalSeconds ?? null;
  const flying = one.state === 'on its way';
  const asking = left?.unanswered === true && flying;
  const late = flying && withdrawalLate(usual, new Date(one.at).toISOString(), now);
  const lost = landing?.status === 'not_credited';
  const state: Move['state'] = lost
    ? 'not credited'
    : one.state === 'failed'
      ? 'came back'
      : asking
        ? 'asking'
        : flying
          ? 'moving'
          : 'arrived';
  const start = 'where' in from && from.where !== 'outside' && from.where !== 'somebody' ? from.where : null;
  const there = to.where === 'somebody' ? 'somebody' : to.where === 'outside' ? 'outside' : to.where;
  const name = to.where === 'somebody' || to.where === 'outside' ? 'its address' : PLACE[to.where];

  const steps: MoveStep[] = [];
  if (start === null) steps.push(step('Seen on the network', one.at));
  else if (asking || (spending && spending.status !== 'sent')) steps.push(step(`Leaving ${PLACE[start]}`, null, 'now'));
  else steps.push(step(`Left ${PLACE[start]}`, one.at));
  if (landing && !lost)
    steps.push(
      step(
        landing.required ? `${landing.confirmations ?? 0} of ${landing.required} confirmations` : 'Waiting for the network',
        null,
        'now',
      ),
    );
  if (state === 'arrived') steps.push(step(`Reached ${name}`, time(left?.arrivedAt) ?? one.at));
  else if (state === 'not credited') steps.push(step('Not credited', one.at, 'failed'));
  else if (state === 'came back')
    steps.splice(0, steps.length, step(`Didn’t leave ${start ? PLACE[start] : 'where it was'}`, one.at, 'failed'));
  else steps.push(step(`Reaches ${name}`, null, steps.some((row) => row.state === 'now') ? 'next' : 'now'));

  const all: Record<Move['state'], Move['now']> = {
    arrived: {
      where: there,
      words: there === 'somebody' || there === 'outside' ? 'It arrived at the address you sent it to.' : HOLDS[there],
    },
    moving:
      spending && spending.status !== 'sent'
        ? { where: start ?? 'not known', words: `Still in ${PLACE[start ?? 'spending']}. It is being sent.` }
        : { where: 'on its way', words: `On its way to ${name}.${late ? ' It takes longer than usual. Don’t send it again.' : ''}` },
    asking: { where: 'not known', words: 'The exchange hasn’t confirmed it yet. We keep checking. Don’t send it again.' },
    'came back': { where: start ?? 'not known', words: start ? HOLDS[start] : 'It didn’t go through.' },
    'not credited': { where: 'outside', words: 'It lies at the exchange’s address and doesn’t come back.' },
    // only a move somebody makes here can wait for them or be called back, and no list tells one of those
    'needs you': { where: 'not known', words: 'It waits for you.' },
    stopped: { where: start ?? 'not known', words: 'It never left.' },
  };

  return {
    id: one.id,
    kind: lost
      ? 'deposit'
      : one.kind === 'own'
        ? to.where === 'trading'
          ? 'deposit'
          : start === 'trading'
            ? 'withdraw'
            : 'move'
        : one.kind === 'in'
          ? 'receive'
          : 'send',
    words: one.words,
    asset: one.asset,
    amount: str(gross),
    fee: unsaid ? null : str(inside),
    arrives: unsaid ? null : lost ? '0' : str(sub(gross, inside)),
    from,
    to,
    startedAt: one.at,
    endedAt: state === 'moving' || state === 'asking' ? null : (time(left?.arrivedAt) ?? one.at),
    state,
    late,
    now: all[state],
    steps,
    expected: flying && usual !== null ? one.at + usual * 1000 : null,
    needs: null,
    problem: lost ? one.more : one.state === 'failed' ? 'It didn’t go through, and nothing was taken.' : null,
    canStop: false,
    proof: one.proof ?? null,
  };
}

const isMoney = (one: Moved) => one.kind === 'in' || one.kind === 'out' || one.kind === 'own';
/** Open ones first, then the newest. */
export const movesOf = (moved: readonly Moved[], now: Time): Move[] =>
  moved
    .filter(isMoney)
    .map((one) => moveOf(one, now))
    .sort((a, b) => Number(a.endedAt !== null) - Number(b.endedAt !== null) || b.startedAt - a.startedAt);

/** Everybody money was sent to, the last one first. The services keep their address and no name. */
export function peopleOf(moved: readonly Moved[]): Somebody[] {
  const by = new Map<string, Somebody>();
  for (const one of moved) {
    if (one.kind !== 'out' || one.state !== 'done' || one.other === null || one.legs.length === 0) continue;
    const was = by.get(one.other);
    by.set(one.other, {
      id: one.other,
      name: null,
      address: one.other,
      lastSent: Math.max(was?.lastSent ?? 0, one.at),
      times: (was?.times ?? 0) + 1,
      opens: null,
    });
  }
  return [...by.values()].sort((a, b) => (b.lastSent ?? 0) - (a.lastSent ?? 0));
}
