/** What is said of a payment, an ask, a bill, a link: the same words on the phone and on the Mac. Never "sent" for what nobody saw arrive. */
import { FROZEN } from '../../base/stopped.ts';
import { add, sub } from '../../base/dec.ts';
import { dateWords } from '../../base/locale.ts';
import type { Dec } from '../../plug.ts';
import type { Every, Payee, PayItem, PayState } from '../../plug/pay.ts';
import { thereSays } from '../../get-paid/there.ts';
import { ENGLISH, type Plain, type Speech } from '../../speech/speech.ts';
import { exact } from '../columns/cents.ts';

/** While the account is frozen: instead of what there is, and of what their limit still lets go. */
export { FROZEN };
export const at = (p: Pick<Payee, 'handle'> | null, { say }: Speech = ENGLISH): string => (p ? `@${p.handle}` : say('Somebody'));
/** Whom it is with. Somebody else can have their name by now, and then the name alone would be the wrong person. */
export const withOf = (x: Pick<PayItem, 'who' | 'once'>, speech: Speech = ENGLISH): string =>
  !x.who && x.once ? speech.say('the former {name}', { name: `@${x.once}` }) : at(x.who, speech);
export const capital = (words: string): string => `${words.slice(0, 1).toUpperCase()}${words.slice(1)}`;
export const letterOf = (p: Pick<Payee, 'handle'>): string => [...p.handle][0]!.toUpperCase();
export const EVERY: Record<Every, Plain> = { day: 'every day', week: 'every week', month: 'every month' };
export const sum = (x: Dec): string => exact(x);
/** 20 stands as $20 where it is said in a sentence or on a button, $20.50 stays. */
export const short = (x: Dec): string => sum(x).replace(/\.00$/, '');
export const fullDay = (when: number): string => dateWords(when, { weekday: 'short', day: 'numeric', month: 'short' });

/** `good`: over and well. `wait`: something is still to come. `doubt`: nobody can be sure, or it failed. `over`: over, and nothing came of it. */
export type Tone = 'good' | 'wait' | 'doubt' | 'over';
export const STATE: Record<PayState, readonly [Plain, Tone]> = {
  planned: ['Not due yet', 'wait'],
  'on its way': ['On its way', 'wait'],
  arrived: ['Paid', 'good'],
  unsure: ['Not certain yet', 'doubt'],
  stopping: ['Being stopped', 'wait'],
  stopped: ['Stopped, nothing was taken', 'over'],
  'never left': ['Failed. Nothing was charged', 'over'],
  'not there': ['Nothing left so far', 'doubt'],
  'not paid': ['Not paid: your account was frozen', 'doubt'],
  asked: ['No answer yet', 'wait'],
  'said no': ['Said no', 'over'],
  'taken back': ['Taken back', 'over'],
  waits: ['Not collected yet', 'wait'],
  collecting: ['Being collected', 'wait'],
  'going back': ['On its way back', 'wait'],
  collected: ['Paid', 'good'],
  back: ['Back with you', 'over'],
  runs: ['Goes on', 'wait'],
  ended: ['Over', 'over'],
};
/** Its page went before it was signed. */
const CUT: readonly [Plain, Tone] = ['Nothing was sent', 'doubt'];
/** Made, and not confirmed as far as anybody here knows, so not one of its times goes. */
const NOT_STARTED: readonly [Plain, Tone] = ['Hasn’t started yet', 'doubt'];
/** They froze their account before it went. */
const PAUSED: readonly [Plain, Tone] = ['Paused', 'doubt'];
/** The wallet that signed it was disconnected before it went. */
const UNSIGNED: readonly [Plain, Tone] = ['Not paid: the wallet was disconnected', 'doubt'];
const KEPT_LINK: readonly [Plain, Tone] = ['Not sent: your account was frozen', 'over'];
/** A freeze kept it back, and they haven't paid it since. */
export const isKept = (x: Pick<PayItem, 'state' | 'heldBack'>): boolean =>
  !!x.heldBack && ['not paid', 'asked', 'never left'].includes(x.state);
/** Nothing has left for one of these. Of any other that hasn't arrived nobody knows it yet. */
export const NOT_GONE: readonly PayState[] = ['planned', 'never left', 'not paid', 'stopped', 'said no', 'taken back'];
/** Of one that repeats: how many of its times went out and what they came to, and of how many nobody can say yet. */
export function wentOf(x: Pick<PayItem, 'amount' | 'each'>): { all: number; gone: number; paid: string; open: number } {
  const each = x.each ?? [],
    gone = each.filter((one) => one.state === 'arrived');
  return {
    all: each.length,
    gone: gone.length,
    paid: sum(add('0', ...gone.map(() => x.amount))),
    open: each.filter((one) => one.state !== 'arrived' && !NOT_GONE.includes(one.state)).length,
  };
}
/** One that repeats can be stopped after some of its times went out: then those are said, and never that nothing was taken. */
function stoppedOf(x: Pick<PayItem, 'amount' | 'each'>): readonly [string, Tone] {
  const { all, gone, paid, open } = wentOf(x);
  if (open) return ['Stopped, not certain yet', 'doubt'];
  return gone ? [`Stopped, ${gone} of ${all} went out: ${paid}`, 'over'] : STATE.stopped;
}
export const stateOf = (
  x: Pick<PayItem, 'state' | 'cut' | 'heldBack' | 'heldFor'> &
    (Pick<PayItem, 'kind' | 'waits' | 'amount' | 'each'> | { kind?: never; waits?: 'frozen' }) & { final?: boolean },
  { say }: Speech = ENGLISH,
): readonly [string, Tone] => {
  if (!x.cut && !isKept(x) && x.waits !== 'frozen' && x.kind === 'repeat' && x.state === 'stopped') return stoppedOf(x);
  const [words, tone] = x.cut
    ? CUT
    : isKept(x)
      ? x.kind === 'link'
        ? KEPT_LINK
        : x.heldFor
          ? UNSIGNED
          : STATE['not paid']
      : x.waits === 'frozen'
        ? PAUSED
        : x.kind === 'repeat' && x.state === 'not there'
          ? NOT_STARTED
          : STATE[x.state];
  if (words === 'Paid') return [say(thereSays(x.final !== false)), tone];
  return [say(words), tone];
};
/** Of a bill: who paid. A payment that is still on its way hasn't. */
export const hasPaid = (x: Pick<PayItem, 'state'>): boolean => x.state === 'arrived';
/** Of one that repeats: each time that reached them, a payment of its own on its own day. */
export const timesOf = (x: PayItem): readonly PayItem[] =>
  x.kind !== 'repeat'
    ? []
    : (x.each ?? []).flatMap(({ id, at, came, final, proof, state }) =>
        state !== 'arrived'
          ? []
          : [
              {
                ...({ id, kind: 'payment', state, way: x.way, who: x.who, amount: x.amount, note: x.note, at: came ?? at } as const),
                ...(x.once ? { once: x.once } : {}),
                ...{ final: final ?? false, waits: null, ends: null, may: [], proof: proof ?? null },
              },
            ],
      );
export const isOpen = (x: Pick<PayItem, 'state'>): boolean => ['asked', 'on its way', 'unsure', 'planned'].includes(x.state);
/** The state of one part of a bill, or of an ask, from the side of whoever asked. */
export const answerOf = (x: PayItem): readonly [string, Tone] => stateOf(x);

export interface Said {
  title: string;
  /** What stands under it. */
  under: string;
  tone: Tone;
}
/** One line of a list, and the head of its own page. */
export function saysOf(x: PayItem, speech: Speech = ENGLISH): Said {
  const { say } = speech,
    [state, tone] = stateOf(x, speech),
    who = withOf(x, speech),
    about = x.note ? ` · ${x.note}` : '';
  switch (x.kind) {
    case 'payment':
      return { title: x.way === 'in' ? capital(`${who} paid you`) : say('To {name}', { name: who }), under: `${state}${about}`, tone };
    case 'ask': {
      if (x.way === 'out') return { title: `You asked ${who}`, under: `${answerOf(x)[0]}${about}`, tone };
      const open = x.may.includes('yes');
      return {
        title: capital(open ? `${who} asks you` : `${who} asked you`),
        under: open && !x.heldBack ? (x.note ?? 'No reason given') : `${answerOf(x)[0]}${about}`,
        tone,
      };
    }
    case 'bill': {
      const parts = x.parts ?? [],
        paid = parts.filter(hasPaid).length,
        open = parts.some(isOpen);
      return {
        title: x.note ?? 'Shared bill',
        under: paid === parts.length ? 'Everybody paid' : `${paid} of ${parts.length} paid`,
        tone: open ? 'wait' : paid === parts.length ? 'good' : 'over',
      };
    }
    case 'repeat': {
      const next = x.each?.find((e) => e.state === 'planned' || e.state === 'on its way');
      return {
        title: capital(`${who}, ${x.every ? EVERY[x.every] : 'again and again'}`),
        under: x.state === 'runs' && next && x.waits !== 'frozen' ? `Next ${fullDay(next.at)}${about}` : `${state}${about}`,
        tone,
      };
    }
    case 'link':
      return {
        title:
          x.way === 'in'
            ? say('A link from {name}', { name: who })
            : x.who
              ? say(x.state === 'collected' ? '{name} collected your link' : '{name} collects your link', { name: who })
              : say('Your link'),
        under:
          x.state === 'waits' && x.ends && x.waits !== 'frozen'
            ? `${state} · ${say('until {day}', { day: speech.date(fullDay(x.ends), x.ends, true) })}`
            : `${state}${about}`,
        tone,
      };
  }
}
export const needsMe = (x: PayItem): boolean => x.may.includes('yes');
/** Over what waits for them on Home. */
export const needsWords = (all: readonly PayItem[]): string => (all.some(needsMe) ? 'Somebody asks you' : 'This wasn’t sent');
export const goesOn = (x: PayItem): boolean =>
  x.kind === 'bill'
    ? (x.parts ?? []).some(isOpen)
    : isOpen(x) || ['stopping', 'waits', 'collecting', 'going back', 'runs'].includes(x.state);
/** A label for a face that has no picture. */
export const moneyOf = (x: PayItem): string => {
  if (x.kind === 'bill' && x.got !== undefined) return `${short(x.got)} of ${short(owedOf(x))}`;
  // Each time that arrived stands beside it with its amount, so here it is how many.
  const { all, gone } = wentOf(x);
  if (x.kind === 'repeat' && gone && !goesOn(x)) return `${gone} of ${all}`;
  return `${x.way === 'in' && !x.may.includes('yes') && x.state === 'arrived' && x.kind !== 'ask' ? '+' : ''}${sum(x.amount)}`;
};
/** What the others owe of a bill in all. */
export const owedOf = (x: PayItem): Dec => sub(x.amount, x.mine ?? '0');
