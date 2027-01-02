import { toAmount, toInstant } from '@intafaced/money-contract';
import type { Holding, Move, Overview, SavingsState } from '@intafaced/savings-contract';
import { formatEther } from 'viem';
import type { App } from './app.js';
import { movesWhere, planNow, type MoveRow, type PersonRow, type PlanRow } from './db.js';
import { countedTo } from './book.js';
import type { Head } from './network.js';
import type { Holder } from './people.js';
import { firstFrom, goesInFrom, isHeld, lastOf, nowBy, type Last } from './moves.js';
import { heldFor } from './held.js';
import {
  canBring,
  canLeave,
  canPut,
  comingOut,
  countedOnce,
  earned,
  hasEnded,
  mayCome,
  pictureOf,
  purseOf,
  type Picture,
  type Purse,
} from './holding.js';
import { planView } from './plans.js';
import { keepFor } from './spent.js';
import { spokenFor } from './spoken.js';

export const gain = (units: bigint): string => (units < 0n ? `-${toAmount(-units)}` : toAmount(units));

export function moveView(app: App, move: MoveRow, head: Head | null): Move {
  const final = head?.final.number ?? -1n;
  const [landed, isFinal] = [move.run_block !== null, move.run_block !== null && move.run_block <= final];
  const { explorer } = app.network.at;
  // Held while the network had it already: it can still take it, and mostly does.
  const canLand =
    move.dead_at === null && move.because === 'level' && move.gave_up !== 'pool_short' && (head === null || head.newest.time < move.before);
  const whyNot = move.over ?? (canLand ? null : move.gave_up);
  return {
    id: move.id,
    way: move.way,
    because: move.run_because ?? move.because,
    state: landed ? (isFinal ? 'done' : 'arrived') : whyNot === null ? 'sending' : 'not_done',
    final: isFinal || (!landed && move.over !== null),
    amount: toAmount(BigInt(move.run_units ?? move.units)),
    why: landed ? null : whyNot,
    fee: move.fee_wei === null ? null : { amount: formatEther(BigInt(move.fee_wei)), coin: 'ETH' },
    transaction:
      move.run_tx === null
        ? null
        : {
            hash: move.run_tx,
            url: explorer === null ? null : `${explorer}/tx/${move.run_tx}`,
            block: move.run_block === null ? null : String(move.run_block),
          },
    at: move.created_at.toISOString(),
  };
}

function holdingOf(app: App, picture: Picture): Holding {
  const { position, flows, lostAt } = picture;
  const [now, out] = [canLeave(app, picture, []), comingOut(picture)];
  const gains = earned(picture);
  const why = !canBring(app, picture)
    ? 'must_sign'
    : position.pays < position.worth
      ? 'lent_out'
      : out > 0n || picture.beside !== null
        ? 'on_its_way'
        : null;
  return {
    worth: toAmount(position.worth),
    canLeaveNow: toAmount(now),
    why: now >= position.worth ? null : why,
    earned: gains === null ? null : gain(gains),
    putIn: toAmount(flows.putIn),
    takenOut: toAmount(flows.takenOut),
    lostAt: lostAt === null ? null : toInstant(lostAt),
  };
}
function stateOf(app: App, picture: Picture): SavingsState {
  const { plan, position, going, mayTake, lowest, head } = picture;
  if (plan === undefined) return 'off';
  // A crumb of a share that is worth less than the smallest part of a dollar can't come back, and nobody waits for it.
  if (plan.off_at !== null)
    return position.worth > 0n || going.length > 0 || mayCome(picture).some((move) => move.way === 'in') ? 'stopping' : 'off';
  if (canPut(app, picture)) return 'on';
  // The permits are on their way.
  const isYoung = plan.for_dollars !== null && plan.permit_until > nowBy(head) && !(mayTake && position.allowed);
  return isYoung && plan.runner === app.runner && plan.number >= lowest && !hasEnded(picture) ? 'starting' : 'must_sign';
}
/** What we can say about it without seeing the network: only what they told us themselves. */
const stateUnseen = (plan: PlanRow | undefined): SavingsState => (plan === undefined ? 'off' : plan.off_at === null ? 'on' : 'stopping');

/** In percent, from millionths. */
const percent = (millionths: bigint): string => {
  const [whole, part] = [millionths / 10_000n, (millionths % 10_000n).toString().padStart(4, '0').replace(/0+$/, '')];
  return part === '' ? `${whole}` : `${whole}.${part}`;
};

/** In dollars, from hundred-millionths, without zeros at the end. */
const priceText = (price: bigint): string => {
  const [sign, size] = price < 0n ? ['-', -price] : ['', price];
  const part = (size % 100_000_000n).toString().padStart(8, '0').replace(/0+$/, '');
  return `${sign}${size / 100_000_000n}${part === '' ? '' : `.${part}`}`;
};

const UNSAID = { spokenFor: null, spokenBy: null } as const;

/** As `overviewOf`, for whoever may have another wallet since. What lies in the one before it is no money that the new one could pay with. */
export async function overviewFor(app: App, holder: Holder | null): Promise<Overview> {
  const seen = await overviewOf(app, holder?.person ?? null);
  return holder?.isBefore ? { ...seen, elsewhere: holder.person.wallet, free: null, freeAt: null, coming: null, ...UNSAID } : seen;
}
export async function overviewOf(app: App, person: PersonRow | null): Promise<Overview> {
  const { settings, network, sql } = app;
  const base = {
    wallet: person !== null,
    coin: settings.env.SAVINGS_COIN,
    network: network.at.name,
    dollars: { chainId: network.at.chainId, token: network.dollars.verifyingContract },
    at: [
      network.savings,
      ...(person === null ? [] : [person.pool]),
      ...[...network.places.keys()].filter((one) => one !== network.savings),
    ],
    practice: app.borrower !== null,
    offers: { from: null, keep: toAmount(settings.keepFloor), most: toAmount(settings.most), leastMove: toAmount(settings.least) },
    practiceDay: app.borrower === null || person === null ? null : person.day,
  };
  if (person === null)
    return {
      ...base,
      asOf: null,
      state: 'off',
      plan: null,
      canSignStop: false,
      free: null,
      freeAt: null,
      coming: null,
      ...UNSAID,
      savings: null,
      rate: null,
      next: null,
      walletOff: false,
      held: null,
      moves: [],
    };
  const [picture, first, plan, rows, counted, held] = await Promise.all([
    pictureOf(app, person),
    purseOf(app, person),
    planNow(sql, person.user_id),
    movesWhere(sql, sql`WHERE m.user_id = ${person.user_id} ORDER BY m.created_at DESC LIMIT 100`),
    countedTo(sql),
    heldFor(app, person.user_id),
  ]);
  const { purse, coming } = picture === null ? { purse: first, coming: null } : await countedOnce(app, picture, first);
  const shown = {
    ...base,
    plan: plan === undefined || plan.off_at !== null ? null : planView(plan),
    free: purse === null ? null : toAmount(purse.free > 0n ? purse.free : 0n),
    freeAt: purse === null ? null : toInstant(purse.at),
    coming: coming === null ? null : toAmount(coming),
    walletOff: plan !== undefined && plan.off_at === null && rows.find((row) => row.way === 'in')?.over === 'wallet_off',
    held,
    // What was turned down before anything was sent is tried again, and is nothing that happened.
    moves: rows
      .filter((row) => row.way === 'out' || row.over === null || row.sent_tx !== null || row.run_block !== null)
      .slice(0, 50)
      .map((row) => moveView(app, row, counted)),
  };
  if (picture === null)
    return { ...shown, asOf: null, state: stateUnseen(plan), canSignStop: false, ...UNSAID, savings: null, rate: null, next: null };
  const { head, pool, dollar } = picture;
  const state = stateOf(app, picture);
  const isOn = state === 'on' || state === 'starting';
  // Their moves were read a moment before or after the rest. One of them that is on its way here is never told as still to come too.
  const isMoving = shown.moves.some((move) => move.state === 'sending');
  const [keep, last, spoken] = await Promise.all([
    isOn ? null : keepFor(app, person, head),
    lastOf(sql, picture.person, picture.plan),
    purse === null ? null : spokenFor(app, person.user_id, purse.settled),
  ]);
  return {
    ...shown,
    offers: {
      ...shown.offers,
      from: isOn ? null : (firstFrom(app, last)?.toISOString() ?? null),
      keep: keep === null ? shown.offers.keep : toAmount(keep),
    },
    asOf: { block: head.newest.number.toString(), at: toInstant(head.newest.time) },
    state,
    canSignStop:
      plan !== undefined && plan.off_at !== null && plan.stop_signature === null && plan.number >= picture.lowest && !hasEnded(picture),
    ...(spoken ?? UNSAID),
    savings: holdingOf(app, picture),
    rate:
      pool === null
        ? null
        : { percent: percent(pool.rate), paidBy: 'practice', poolHas: toAmount(pool.has), poolLent: toAmount(pool.lent) },
    dollar: { price: dollar.price === null ? null : priceText(dollar.price), isOne: dollar.isOne },
    next: state === 'on' && purse !== null && held === null && !isMoving && dollar.isOne ? nextOf(app, picture, { purse, last }) : null,
  };
}
/** What goes in by itself next, if nothing changes, and from when on. */
function nextOf(app: App, picture: Picture, { purse, last }: { purse: Purse; last: Last }): Overview['next'] {
  const { person, plan, position, going } = picture;
  const from = plan && going.length === 0 ? goesInFrom(app, { person, plan, last }) : null;
  if (plan === undefined || from === null) return null;
  const keep = BigInt(plan.keep);
  const [over, room] = [purse.free - keep, BigInt(plan.most) - position.worth];
  const units = over < room ? over : room;
  const next = { from: from.toISOString(), again: last.tries > 0 };
  if (units >= app.settings.least) return { amount: toAmount(units), ...next };
  return last.missed !== null && isHeld(last, { lies: purse.has - keep, least: app.settings.least })
    ? { amount: toAmount(BigInt(last.missed.units)), ...next }
    : null;
}
