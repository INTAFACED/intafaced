import { sleep } from '@intafaced/contracts/sleep';
import { displayAmount, formatAmount, parseAmount } from '../../../../shared/money';
import { keys, type VenuePosition } from '../../venue-api';
import { sendClose, sendCloseAgain } from './close-answer';
import { heldIn, passedWords, placeOf, stopRequest, type OldStop, type Placed, type StepsDoor, type StepsPlan } from './steps-plan';
import { isEngineStopOf, isStopOf, samePosition, stopLeft } from './stop-cover';

const READS = 5;
const READ_GAP_MS = 1_500;

export type StepState = 'none' | 'waiting' | 'doing' | 'checking' | 'done' | 'unknown' | Exclude<Placed, string>;
export type StepName = 'close' | 'stop' | 'old' | 'target';
export const STEP_ORDER: readonly StepName[] = ['close', 'stop', 'old', 'target'];

export interface Stands {
  readonly size: string;
  readonly stops: readonly string[];
  readonly covers: string | null;
  readonly whole: boolean;
}

export interface StepsNow extends Readonly<Record<StepName, StepState>> {
  readonly closeId: string | null;
  readonly filled: string | null;
  readonly stands: Stands | 'unknown' | null;
  readonly tries: number;
  readonly working: boolean;
}

export const stepsAtStart = (plan: StepsPlan): StepsNow => ({
  close: plan.close ? 'waiting' : 'none',
  stop: plan.stop ? 'waiting' : 'none',
  old: plan.leaves.length > 0 ? 'waiting' : 'none',
  target: plan.target ? 'waiting' : 'none',
  closeId: null,
  filled: null,
  stands: null,
  tries: 0,
  working: true,
});

const over = (state: StepState) => state === 'none' || state === 'done';
export const nextStep = (now: StepsNow): StepName | null => STEP_ORDER.find((name) => !over(now[name])) ?? null;

export function wayOn(now: StepsNow): { readonly step: StepName; readonly how: 'finish' | 'review' } | null {
  const step = nextStep(now);
  if (step === null || now.working) return null;
  const state = now[step];
  return { step, how: typeof state === 'object' && !state.again ? 'review' : 'finish' };
}

async function heldAfter(door: StepsDoor, plan: StepsPlan, filled: string | null): Promise<VenuePosition | 'gone' | 'unread' | 'changed'> {
  const was = plan.position;
  const expected = parseAmount(was.size) - parseAmount(filled ?? '0');
  let seen: VenuePosition | 'gone' | 'unread' | 'changed' = 'unread';
  for (let n = 0; n < READS; n++) {
    if (n > 0) await sleep(READ_GAP_MS);
    const read = await door.venue.positions(door.owner).catch(() => null);
    if (!read?.ok) continue;
    const held = heldIn(read.data.value, was.symbol);
    if (!held) seen = 'gone';
    else if (held.side !== was.side || parseAmount(held.size) > parseAmount(was.size)) return 'changed';
    else if (filled === null) return samePosition(was, held) ? held : 'changed';
    else if (parseAmount(held.size) <= expected) return held;
    else seen = held;
  }
  return seen;
}

async function oldGone(door: StepsDoor, plan: StepsPlan, { old, tries }: { readonly old: OldStop; readonly tries: number }) {
  const { venue, owner, run, t } = door;
  const { symbol } = plan.position;
  const price = displayAmount(old.price);
  const rests = async () => {
    const read = await venue.orderByClientId(owner, old.id).catch(() => null);
    return read?.ok ? read.data.value !== null && read.data.value.status === 'open' : null;
  };
  if (tries > 1 && (await rests()) === false) return null;
  const draft = `steps${plan.draft}${tries > 1 ? `:${tries}` : ''}`;
  const answer = await (
    old.actionKey
      ? run({ kind: 'cancel_order', symbol, clientOrderKey: old.actionKey }, { actionKey: `${keys.cancel(old.actionKey)}:${draft}` })
      : run(
          { kind: 'cancel_orders', orders: [{ symbol, venueClientOrderId: old.id }] },
          { actionKey: keys.cancelBatch(owner, `${old.id.slice(2)}-${draft}`) },
        )
  ).catch(() => null);
  const outcome = answer?.kind === 'outcome' ? answer.outcome : null;
  if (outcome?.accepted && (outcome.legs?.[0]?.accepted ?? true)) return null;
  const still = await rests();
  if (still === false) return null;
  if (still === null) return { refused: t('Old unread', { price }), again: true };
  return {
    refused: answer && answer.kind !== 'unknown' && !outcome?.accepted ? door.answerWords(answer) : t('Old open', { price }),
    again: true,
  };
}

async function standsNow({ venue, owner }: StepsDoor, plan: StepsPlan, wants: boolean): Promise<Stands | 'unknown'> {
  let seen: Stands | 'unknown' = 'unknown';
  for (let n = 0; n < READS; n++) {
    if (n > 0) await sleep(READ_GAP_MS);
    const [positions, orders, exits] = await Promise.all([
      venue.positions(owner).catch(() => null),
      venue.openOrders(owner).catch(() => null),
      venue.protections(owner).catch(() => null),
    ]);
    if (!positions?.ok || !orders?.ok || !exits?.ok) continue;
    const held = heldIn(positions.data.value, plan.position.symbol);
    if (!held) return { size: '0', stops: [], covers: null, whole: true };
    const { protections } = exits.data;
    const stops = [
      ...orders.data.value.filter((order) => isStopOf(held, order)).map((order) => order.trigger!.price),
      ...protections.filter((exit) => isEngineStopOf(held, exit)).flatMap((exit) => exit.triggerPrice ?? []),
    ];
    seen = { size: held.size, stops, ...stopLeft(held, { openOrders: orders.data.value, protections, leaving: new Set() }) };
    if (!wants || seen.covers !== null) return seen;
  }
  return seen;
}

export async function runSteps(door: StepsDoor, plan: StepsPlan, was: StepsNow, say: (now: StepsNow) => void): Promise<StepsNow> {
  const { t } = door;
  let now: StepsNow = { ...was, stands: null, tries: was.tries + 1, working: true };
  const set = (change: Partial<StepsNow>) => {
    now = { ...now, ...change };
    say(now);
  };
  const end = async () => {
    const stands = await standsNow(door, plan, now.stop === 'done');
    set({ stands, working: false });
    return now;
  };

  if (plan.close && now.close !== 'done') {
    const { intent, leg } = plan.close;
    const send = {
      venue: door.venue,
      run: door.run,
      place: placeOf(door.owner, plan.position),
      leg,
      intent,
      onChecking: () => set({ close: 'checking' }),
    };
    const again = now.close === 'unknown';
    set({ close: 'doing' });
    const heard = again ? await sendCloseAgain(send, now.closeId) : await sendClose(send);
    if (heard.kind === 'unanswered') {
      set({ close: 'unknown', closeId: heard.id });
      return end();
    }
    if (heard.kind === 'refused') {
      set({ close: { refused: door.answerWords(heard.answer), again: false } });
      return end();
    }
    const { filled } = heard.order;
    if (parseAmount(filled) <= 0n) {
      set({ close: { refused: t('Nothing filled'), again: false } });
      return end();
    }
    set({ close: 'done', filled: formatAmount(parseAmount(filled)) });
  }

  const next = () => (over(now.stop) ? 'target' : 'stop');
  if (!over(now.stop) || !over(now.target)) {
    const held = await heldAfter(door, plan, now.filled);
    if (typeof held === 'string') {
      set({ [next()]: { refused: t(`Left ${held}`), again: held === 'unread' } });
      return end();
    }
    for (const role of ['stop', 'target'] as const) {
      if (over(now[role])) continue;
      if (role === 'target' && !over(now.old)) break;
      if (role === 'stop' && plan.stop!.standing) {
        set({ stop: 'done' });
        continue;
      }
      set({ [role]: 'doing' });
      const request = stopRequest(door, plan, { role, quantity: held.size });
      const passed = passedWords(door, request, held.markPrice);
      const placed = passed ? { refused: passed, again: false } : await door.place(request, plan[role]!.rests);
      set({ [role]: placed === 'set' ? 'done' : placed });
      if (placed !== 'set') return end();
      if (role === 'stop' && !(await leaveOld())) return end();
    }
  }
  if (now.stop === 'done' && !over(now.old) && !(await leaveOld())) return end();
  if (!over(now.target)) return runSteps(door, plan, { ...now, tries: now.tries - 1 }, say);
  return end();

  async function leaveOld(): Promise<boolean> {
    if (over(now.old)) return true;
    set({ old: 'doing' });
    for (const old of plan.leaves) {
      const kept = await oldGone(door, plan, { old, tries: now.tries });
      if (kept) {
        set({ old: kept });
        return false;
      }
    }
    set({ old: 'done' });
    return true;
  }
}
