/** One move of money as the screens tell it: how far it is, where the money is this moment, and who it went to. */
import { withdrawalLate } from '@intafaced/contracts/protocol-venue-account';
import { add, dec, str, sub, ZERO, type Scaled } from '../../../data/decimal';
import { clockTime, dayDate } from '../../../shared/time';
import type { Time } from '../../plug';
import type { End, Move, MoveStep, Somebody, Where } from '../../plug/money';
import type { AtPartner, Moved } from './moved';
import { NOBODY, type Names } from './names';

export const PLACE: Record<Where, string> = {
  trading: 'your trading account',
  wallet: 'your wallet',
  spending: 'Spending',
  savings: 'savings',
  protected: 'protected money',
  ideas: 'your ideas and copies',
  orders: 'your wallet for orders',
};
const HOLDS: Record<Where, string> = {
  trading: 'In your trading account.',
  wallet: 'In your wallet.',
  spending: 'In Spending.',
  savings: 'In savings.',
  protected: 'In protected money.',
  ideas: 'With your ideas and copies.',
  orders: 'In your wallet for orders.',
};
/** What the wallet's transaction alone would call arrived, while whoever is paid doesn't have it. */
const AT_PARTNER: Record<AtPartner['is'], readonly [Move['state'], Move['now']['where']]> = {
  waits: ['moving', 'on its way'],
  unseen: ['asking', 'not known'],
  back: ['came back', 'wallet'],
  'not paid': ['came back', 'not known'],
};
const size = (one: Scaled) => (one < ZERO ? -one : one);
const time = (one: string | null | undefined): Time | null => (one ? Date.parse(one) : null);
const GRACE_MS = 180_000;
/** Late is only what should have been here: by its own time when that is known, else by how long its way usually takes. */
export const isLate = (due: Time | null, usual: number | null, since: Time, now: Time): boolean =>
  due === null ? withdrawalLate(usual, new Date(since).toISOString(), now) : now > due + GRACE_MS;
export const LATE = 'Delayed. Don’t send it again.';
export const lands = (due: Time, now: Time): string => {
  const day = dayDate(due);
  return `Lands in trading ${day === dayDate(now) ? 'at' : `on ${day},`} ${clockTime(due)}.`;
};

function ends(one: Moved): { from: End; to: End } {
  if (one.kind === 'own' && one.to !== null) {
    const out = one.legs.find((leg) => leg.amount < ZERO && leg.where !== one.to);
    // nothing sent yet: it still lies in the place that the row names
    const still = one.where !== one.to ? one.where : null;
    return { from: { where: out?.where ?? still ?? 'wallet' }, to: { where: one.to } };
  }
  if (one.kind === 'in')
    return {
      from: { where: 'outside', address: one.other, ...(one.name ? { name: one.name } : {}) },
      to: { where: one.where ?? 'wallet' },
    };
  const lost = one.row && 'landing' in one.row;
  const from: End = { where: lost ? 'wallet' : (one.where ?? 'wallet') };
  return {
    from,
    to:
      lost || one.other === null
        ? { where: 'outside', address: one.other }
        : { where: 'somebody', address: one.other, name: one.name ?? null },
  };
}

const step = (words: string, at: Time | null, state?: MoveStep['state']): MoveStep => ({
  words,
  at,
  state: state ?? (at === null ? 'next' : 'done'),
});

export function moveOf(one: Moved, now: Time): Move {
  if (one.row && 'spent' in one.row) return one.row.spent;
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
  const comesOff = one.fee && one.fee.asset === one.asset && !one.fee.gas;
  const kept = waits ? dec(spending.partnerFee) : comesOff ? one.fee.amount : ZERO;
  const inside = left ? taken : (kept ?? ZERO);
  // paid in another coin or to the network, it can't stand in `fee`, and it is never told as none
  const beside = !left && one.fee && !comesOff && one.fee.amount !== ZERO ? one.fee : null;
  const unsaid = one.unsaid !== undefined || kept === null || (left !== null && !left.networkFee.known);
  // A line between two places tells what arrived, so the fee comes on top. One to somebody else may have it inside already (a withdrawal) or
  // not (a transfer): what went out of the account says it for both.
  const told = size(dec(one.amount) ?? ZERO);
  const went = one.legs.reduce((sum, leg) => (leg.where === one.where && leg.asset === one.asset ? sub(sum, leg.amount) : sum), ZERO);
  const gross = left
    ? add(dec(left.amount) ?? ZERO, left.fee.known ? (dec(left.fee.value) ?? ZERO) : ZERO)
    : one.kind === 'out' && comesOff
      ? went
      : add(told, inside);

  const usual = left?.arrivalSeconds ?? null;
  const flying = one.state === 'on its way';
  const asking = left?.unanswered === true && flying;
  const due = time(landing?.arrivesAt);
  const over = flying && isLate(due, usual, one.at, now);
  const [late, unread] = [over && !one.unread, over && one.unread === true];
  const lost = landing?.status === 'not_credited';
  const partner = one.state === 'done' ? one.partner : undefined;
  const state: Move['state'] = lost
    ? 'not credited'
    : one.state === 'failed'
      ? 'came back'
      : asking
        ? 'asking'
        : flying
          ? 'moving'
          : partner
            ? AT_PARTNER[partner.is][0]
            : 'arrived';
  const start = 'where' in from && from.where !== 'outside' && from.where !== 'somebody' ? from.where : null;
  const there = to.where === 'somebody' ? 'somebody' : to.where === 'outside' ? 'outside' : to.where;
  const them = to.where === 'somebody' ? to.name : null;
  const name =
    them ??
    (to.where === 'somebody' || to.where === 'outside' ? 'its address' : one.elsewhere ? 'the account you had then' : PLACE[to.where]);

  const steps: MoveStep[] = [];
  if (start === null)
    steps.push(
      step(
        one.fromUs
          ? `${one.asset} for network fees, from INTAFACED`
          : one.grant
            ? `${one.asset === 'USDC' ? 'Dollars' : one.asset} added by INTAFACED`
            : 'Seen on the network',
        one.at,
      ),
    );
  else if (asking || (spending && spending.status !== 'sent')) steps.push(step(`Leaving ${PLACE[start]}`, null, 'now'));
  else steps.push(step(`Left ${PLACE[start]}`, one.at));
  if (landing && !lost)
    steps.push(
      step(
        landing.required
          ? `${landing.confirmations ?? 0} of ${landing.required} confirmations`
          : due
            ? 'On its way'
            : 'Waiting for the network',
        null,
        'now',
      ),
    );
  const reached = one.creditedAt === undefined ? (time(left?.arrivedAt) ?? one.at) : one.creditedAt;
  if (state === 'arrived') steps.push(step(`Reached ${name}`, reached, 'done'));
  else if (state === 'not credited') steps.push(step('Not credited', one.at, 'failed'));
  else if (partner?.is === 'back') steps.push(step('Came back', null, 'done'));
  else if (partner?.is === 'not paid') steps.push(step(`${name} wasn’t paid`, null, 'failed'));
  else if (state === 'came back')
    steps.splice(0, steps.length, step(`Didn’t leave ${start ? PLACE[start] : 'where it was'}`, one.at, 'failed'));
  else steps.push(step(`Reaches ${name}`, null, steps.some((row) => row.state === 'now') ? 'next' : 'now'));

  const all: Record<Move['state'], Move['now']> = {
    arrived: {
      where: there,
      words:
        there === 'somebody' || there === 'outside'
          ? `Arrived at ${them === null ? 'the address you sent it to' : `${them}’s address`}.`
          : one.elsewhere
            ? 'Arrived in the account you had then.'
            : HOLDS[there],
    },
    moving:
      spending && spending.status !== 'sent'
        ? { where: start ?? 'not known', words: `Still in ${PLACE[start ?? 'spending']}. It is being sent.` }
        : { where: 'on its way', words: late ? LATE : due === null ? `On its way to ${name}.` : lands(due, now) },
    asking: { where: 'not known', words: 'Unconfirmed by the exchange. We keep checking. Don’t send it again.' },
    'came back': { where: start ?? 'not known', words: start ? HOLDS[start] : 'It didn’t go through.' },
    'not credited': { where: 'outside', words: 'Not credited. It’s at the exchange’s address and can’t be recovered.' },
    // only a move somebody makes here can wait for them or be called back, and no list tells one of those
    'needs you': { where: 'not known', words: 'Needs your confirmation.' },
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
    fee: unsaid || one.networkFeeUnknown ? null : str(inside),
    arrives: unsaid || (one.gets !== undefined && one.gets?.currency !== 'USD') ? null : lost ? '0' : str(sub(gross, inside)),
    ...(one.gets ? { bankDelivery: one.gets } : {}),
    ...(beside ? { also: { asset: beside.asset, amount: str(beside.amount) } } : {}),
    ...(beside?.asset === one.asset && start === 'wallet' && (state !== 'came back' || partner)
      ? { left: str(add(gross, beside.amount)) }
      : {}),
    ...(one.handedIn ? { weSend: true as const } : {}),
    ...(one.paid ? { paid: one.paid } : {}),
    ...(partner ? { partner: true as const } : {}),
    ...(partner?.is === 'back' ? { returned: 'undone' as const } : {}),
    ...(one.fromUs ? { forFees: true as const } : {}),
    from,
    to,
    startedAt: one.at,
    endedAt: state === 'moving' || state === 'asking' ? null : (reached ?? one.at),
    state,
    late,
    ...(unread ? { unread } : {}),
    ...(one.elsewhere ? { elsewhere: true as const } : {}),
    now: partner ? { where: AT_PARTNER[partner.is][1], words: partner.words } : all[state],
    steps,
    expected: !flying || unread ? null : (due ?? (usual === null ? null : one.at + usual * 1000)),
    needs: null,
    problem: lost ? one.more : partner?.is === 'not paid' ? partner.words : one.state === 'failed' ? 'It didn’t go through.' : null,
    canStop: false,
    proof: one.proof ?? null,
  };
}

/**
 * Whether the picture of their places still counts this move as on its way (`flying`): its list can say that it is there some seconds before the
 * wallet shows it. A move is named "withdrawal:7", "deposit:0x12ab" or "421614:0x12ab/1", and stands there by the number or the transaction in it.
 */
export const isFlying = (id: string, flying: readonly string[]): boolean =>
  flying.length > 0 &&
  id
    .toLowerCase()
    .split(/[:/]/)
    .some((part) => flying.includes(part));
const isMoney = (one: Moved) => one.kind === 'in' || one.kind === 'out' || one.kind === 'own';
/** Open ones first, then the newest. */
export const movesOf = (moved: readonly Moved[], now: Time, flying: readonly string[] = [], landed: readonly string[] = []): Move[] =>
  moved
    .filter(isMoney)
    .map((one) => {
      if (one.state === 'done' && isFlying(one.id, flying)) return moveOf({ ...one, state: 'on its way' }, now);
      const move = moveOf(one, now);
      return one.state === 'on its way' && isFlying(one.id, landed) ? { ...move, landed: true as const } : move;
    })
    .sort((a, b) => Number(a.endedAt !== null) - Number(b.endedAt !== null) || b.startedAt - a.startedAt);

/** Everybody money was sent to, the last one first, and then those who only have a name so far. */
export function peopleOf(moved: readonly Moved[], names: Names = NOBODY): Somebody[] {
  const by = new Map<string, Somebody>();
  for (const one of moved) {
    if (one.kind !== 'out' || one.state !== 'done' || one.other === null || one.between || one.legs.every((leg) => leg.gas)) continue;
    const was = by.get(one.other);
    by.set(one.other, {
      id: one.other,
      name: names.get(one.other.toLowerCase()) ?? null,
      address: one.other,
      lastSent: Math.max(was?.lastSent ?? 0, one.at),
      times: (was?.times ?? 0) + 1,
      opens: null,
    });
  }
  const paid = new Set([...by.keys()].map((address) => address.toLowerCase()));
  const others = [...names].flatMap(([address, name]): Somebody[] =>
    paid.has(address) ? [] : [{ id: address, name, address, lastSent: null, times: 0, opens: null }],
  );
  return [
    ...[...by.values()].sort((a, b) => (b.lastSent ?? 0) - (a.lastSent ?? 0)),
    ...others.sort((a, b) => (a.name ?? '').localeCompare(b.name ?? '')),
  ];
}
