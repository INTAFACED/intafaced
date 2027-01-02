/** What is said of a payment, an ask, a bill, a link: the same words on the phone and on the Mac. Never "sent" for what nobody saw arrive. */
import { FROZEN } from '../../base/stopped.ts';
import { add, sub } from '../../base/dec.ts';
import { dateWords, timeWords } from '../../base/locale.ts';
import type { Dec } from '../../plug.ts';
import type { Every, Payee, PayItem, PayReviewed, PayState } from '../../plug/pay.ts';
import { thereSays } from '../../get-paid/words.ts';
import { ENGLISH, type Plain, type Speech } from '../../speech/speech.ts';
import { exact } from '../columns/cents.ts';

/** The service won't ask or pay under a name that is somebody else's than the last time, until that was seen. */
export const NAME_CHANGED = 'personal_pay.name_changed';
/** While the account is frozen: instead of what there is, and of what their limit still lets go. */
export { FROZEN };
export const at = (p: Pick<Payee, 'handle'> | null, { say }: Speech = ENGLISH): string => (p ? `@${p.handle}` : say('Somebody'));
/** Whom it is with. Somebody else can have their name by now, and then the name alone would be the wrong person. */
export const withOf = (x: Pick<PayItem, 'who' | 'once'>, speech: Speech = ENGLISH): string =>
  !x.who && x.once ? speech.say('the former {name}', { name: `@${x.once}` }) : at(x.who, speech);
/** What there is to know about the name of whoever it is with. Null: nothing. */
export const nameNow = (x: Pick<PayItem, 'who' | 'once'>, speech: Speech = ENGLISH): string | null =>
  !x.who && x.once
    ? speech.say('{name} belongs to someone else now. This stays with the previous owner of the name, and nobody else sees it.', {
        name: `@${x.once}`,
      })
    : x.who && !x.who.other
      ? changedOf(x.who, speech)
      : null;
/** The same for all it is about: each person of a bill, once. */
export const namesNow = (x: PayItem, speech: Speech = ENGLISH): readonly string[] => [
  ...new Set([x, ...(x.parts ?? [])].flatMap((one) => nameNow(one, speech) ?? [])),
];
export const capital = (words: string): string => `${words.slice(0, 1).toUpperCase()}${words.slice(1)}`;
export const whoSees = (x: Pick<PayItem, 'who' | 'once'>): string => capital(withOf(x));
export const letterOf = (p: Pick<Payee, 'handle'>): string => [...p.handle][0]!.toUpperCase();
export const keyOf = (p: Pick<Payee, 'handle'>): string => p.handle.toLowerCase();
/** "@ana, @ben and @leo". */
export const listOf = (names: readonly string[]): string =>
  names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)!}`;
/** When money last went between the two, as the end of a line. */
export const lastOf = (p: Payee, { say, date }: Speech = ENGLISH): string | null =>
  p.lastPaid !== null && p.lastPaid >= (p.lastGot ?? 0)
    ? say('last {day}', { day: date(dayOf(p.lastPaid), p.lastPaid) })
    : p.lastGot
      ? say('paid you {day}', { day: date(dayOf(p.lastGot), p.lastGot) })
      : null;
/** Who is behind the name has to be looked at before the press. Null: nothing changed. */
export const changedOf = (p: Payee, { say }: Speech = ENGLISH): string | null =>
  p.other
    ? say('{name} now belongs to someone else, not the person you know by that name.', { name: `@${p.handle}` })
    : p.was
      ? say('{was} is called {name} now. It is the same person.', { was: `@${p.was}`, name: `@${p.handle}` })
      : null;
/** What they have to agree to about a name, before the press. The service names it by its id, and its words are English. */
export const mustSays = ({ id, words }: PayReviewed['must'][number], to: Payee | null, { lang, say }: Speech = ENGLISH): string =>
  lang === 'en' || !to
    ? words
    : id === 'renamed' && to.was
      ? say('I mean {name}, who was called {was}.', { name: `@${to.handle}`, was: `@${to.was}` })
      : say('I know that {name} is somebody else now than the one I knew.', { name: `@${to.handle}` });
export const EVERY: Record<Every, Plain> = { day: 'every day', week: 'every week', month: 'every month' };
export const sum = (x: Dec): string => exact(x);
/** 20 stands as $20 where it is said in a sentence or on a button, $20.50 stays. */
export const short = (x: Dec): string => sum(x).replace(/\.00$/, '');
export const dayOf = (when: number): string =>
  new Date(when).toDateString() === new Date().toDateString()
    ? timeWords(when, { hour: '2-digit', minute: '2-digit' })
    : dateWords(when, { day: 'numeric', month: 'short' });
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
const isKept = (x: Pick<PayItem, 'state' | 'heldBack'>): boolean => !!x.heldBack && ['not paid', 'asked', 'never left'].includes(x.state);
/** Nothing has left for one of these. Of any other that hasn't arrived nobody knows it yet. */
const NOT_GONE: readonly PayState[] = ['planned', 'never left', 'not paid', 'stopped', 'said no', 'taken back'];
/** Of one that repeats: how many of its times went out and what they came to, and of how many nobody can say yet. */
function wentOf(x: Pick<PayItem, 'amount' | 'each'>): { all: number; gone: number; paid: string; open: number } {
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
/** It is over, and no money changed hands: its amount is struck out wherever it stands in a list. */
export const nothingMoved = (x: Pick<PayItem, 'state' | 'cut' | 'each'>): boolean =>
  // One that repeats can be stopped after some of its times went out, or while nobody can say so of one.
  !x.each?.some((one) => !NOT_GONE.includes(one.state)) &&
  (!!x.cut || ['never left', 'stopped', 'said no', 'taken back'].includes(x.state));
/** Until when it can still be paid. Null: nobody has said. */
const untilOf = (x: PayItem, { date }: Speech): string | null =>
  x.ends
    ? new Date(x.ends).toDateString() === new Date().toDateString()
      ? date(dayOf(x.ends), x.ends)
      : date(fullDay(x.ends), x.ends, true)
    : null;
/** Before somebody is paid a second time: what is still open towards them. */
export function openSays(x: PayItem, speech: Speech = ENGLISH): string {
  const { say, money } = speech,
    what = { amount: money(sum(x.amount)), name: withOf(x, speech) },
    until = untilOf(x, speech);
  if (x.kind === 'repeat' && ['runs', 'stopping', 'stopped', 'ended'].includes(x.state)) {
    // Of a repeat it is the time that went last. One that a freeze kept back or that was stopped never left.
    const last = x.each?.filter((e) => ['on its way', 'unsure', 'arrived'].includes(e.state)).at(-1),
      often = say(x.every ? EVERY[x.every] : 'again and again');
    return `${openSays({ ...x, kind: 'payment', state: last?.state ?? 'unsure', waits: last?.waits ?? null, note: null }, speech)} ${say(
      x.state === 'runs' ? 'It is what you pay them {often}.' : 'It was part of what you paid them {often}.',
      { often },
    )}`;
  }
  return x.state === 'on its way'
    ? say('{amount} to {name} is already on its way.', what)
    : x.state === 'unsure'
      ? say('{amount} to {name} may be on its way. Not confirmed yet.', what)
      : x.state === 'arrived'
        ? x.note
          ? say('{amount} for {note} reached {name} just now.', { ...what, note: x.note })
          : say('{amount} reached {name} just now.', what)
        : until
          ? say('{amount} to {name} can still go out until {day}.', { ...what, day: until })
          : say('{amount} to {name} failed. You can retry it.', what);
}
/** Under the review of `id`: what comes to them anyway. Nothing has to be agreed to. A time of that very repeat that wasn't paid is no payment beside it. */
export function runsSay(x: PayItem, id: string, speech: Speech = ENGLISH): string {
  const { say, money } = speech,
    next = x.each?.find((e) => e.state === 'planned'),
    missed = x.each?.find((e) => e.id === id),
    day = (at: number): string => speech.date(fullDay(at), at, true);
  if (missed)
    return `${say('This is the missed payment of {day}.', { day: day(missed.at) })} ${next ? say('The next one goes out automatically on {day}.', { day: day(next.at) }) : say('No other one follows.')}`;
  const what = { name: withOf(x, speech), amount: money(sum(x.amount)), often: say(x.every ? EVERY[x.every] : 'again and again') };
  return `${next ? say('You pay {name} {amount} {often} already, next on {day}.', { ...what, day: day(next.at) }) : say('You pay {name} {amount} {often} already.', what)} ${say('This one goes on top of that.')}`;
}
const settlesIn = (x: PayItem, { say }: Speech = ENGLISH): string =>
  x.settles
    ? `${x.settles === 1 ? say('Usually settled within a minute.') : say('Usually settled within {n} minutes.', { n: x.settles })} `
    : '';
/** Of one that repeats and is over or being stopped: what went out of the wallet by it, and what nobody can say yet. */
function repeatMeans(x: PayItem): string | null {
  const { all, gone, paid, open } = wentOf(x),
    went = gone ? `${gone} of ${all} went out, ${paid} in all.` : null;
  if (x.state === 'stopping')
    return `${went ? `${went} ` : ''}${settlesIn(x)}Until the network confirms the stop, ${went ? 'the remaining payments' : 'it'} can still go out.`;
  if (open) return `${went ? `${went} ` : ''}Of ${open} it isn’t confirmed yet whether it went out.`;
  // Stopped: its state says it already.
  return x.state === 'stopped' || !all ? null : (went ?? 'Nothing went out and nothing was charged.');
}
/** Under the state on its own page: what it means for the person who reads it. */
export function meansOf(x: PayItem, speech: Speech = ENGLISH): string | null {
  const { say, money } = speech,
    /** What a freeze kept back is still set aside for it. Left, it is free again, at once or when its time is over. */
    free = { amount: money(short(x.amount)) },
    until = untilOf(x, speech),
    mayStill = until ? say('It can still go out until {day}.', { day: until }) : null,
    ifConfirmed = until
      ? say('If you confirmed it, it can still go out until {day}.', { day: until })
      : say('If you confirmed it, it can still go out.');
  if (x.kind === 'repeat' && !x.cut && ['stopping', 'stopped', 'ended'].includes(x.state)) return repeatMeans(x);
  if (x.waits === 'money')
    return say('Balance too low in the wallet that pays. It goes out automatically once there is enough, or not at all.');
  if (isKept(x))
    return x.kind === 'link'
      ? say('Nothing was sent, and nobody can collect it. Make a new link if you still want one.')
      : x.heldFor
        ? say(
            'Nothing was sent, and this one never goes out. Until you leave it, its amount still counts in your limit. Leave it, then make a new payment.',
          )
        : x.may.includes('finish') || x.may.includes('yes')
          ? (until
              ? say(
                  'Nothing was sent, and it won’t go out on its own. Once your account is unfrozen, you can pay it, until {day}, or leave it.',
                  {
                    day: until,
                  },
                )
              : say('Nothing was sent, and it won’t go out on its own. Once your account is unfrozen, you can pay it, or leave it.')) +
            (x.setAside ? ` ${say('If you leave it, the {amount} is yours to spend again.', free)}` : '')
          : say('Nothing was sent, and it can no longer go out.');
  if (x.waits === 'frozen' && x.kind === 'link' && (x.state === 'waits' || x.state === 'collecting'))
    return until
      ? say('Nobody can collect it while your account is frozen. If it isn’t collected by {day}, it comes back to you.', { day: until })
      : say('Nobody can collect it while your account is frozen.');
  if (x.waits === 'frozen') return say('Paused: you froze your account. Payments due while it is frozen aren’t made up later.');
  if (x.waits === 'left_before_freeze')
    return say('It went out before you froze your account and can’t be called back. It can still arrive.');
  if (x.waits === 'service' && x.state === 'planned') return say('Still being checked. Nothing is sent before that.');
  if (x.waits === 'service') return say('Payments are delayed right now. It goes out automatically, and only once.');
  if (x.cut)
    return x.may.includes('finish')
      ? say('The page closed before you signed it, so nothing was sent. You can still pay it now, or leave it.')
      : say('The page closed before you signed it, so nothing was sent. Start a new one if you still want it.');
  switch (x.state) {
    case 'on its way':
      if (x.slow === 'offered')
        return say(
          'The network fee rose after it was sent, so it is pending. Raise the fee to replace it with the same payment: only one can arrive. We pay the fee.',
        );
      if (x.slow === 'asked')
        return say('The network fee rose, so we are replacing it with a higher fee. It is the same payment: only one can arrive.');
      return say('Usually under a minute. Not arrived yet.');
    case 'arrived':
    case 'collected':
      return x.final ? null : say('Arrived. The network can still reverse it for a few minutes.');
    case 'unsure':
      return say('Not confirmed yet whether it arrived. Don’t pay again. This page keeps checking and updates once it is known.');
    case 'not there':
      // One that went out from here has its signature, and may be tried again. Of any other nobody here knows whether it was confirmed.
      return x.may.includes('again')
        ? `${say('The connection broke.')} ${mayStill ?? say('It never got through.')} ${say('Retrying sends the same payment, so it can’t go out twice.')}`
        : `${say('It was opened in another tab, on another device, or here before you signed out.')} ${ifConfirmed} ${
            x.may.includes('finish')
              ? `${say('Finish this one instead of starting a new one: it can’t go out twice.')} ${say('Or leave it, and it never goes out.')}`
              : say('Leave it, and it never goes out.')
          }`;
    case 'never left':
      // It says why, and that nothing was sent.
      return x.refused
        ? `${speech.lang === 'en' ? x.refused : say('It failed. Nothing was sent.')} ${say('It isn’t retried automatically. You can retry it, or pay something else.')}`
        : null;
    case 'stopping':
      // One that a freeze kept back: we send it to nobody any more, and its money is free once the network has the stop.
      if (x.heldBack) return settlesIn(x, speech) + say('Once the network confirms it, the {amount} is yours to spend again.', free);
      return settlesIn(x, speech) + say('Until the network confirms the stop, it can still go out.');
    case 'asked':
      return x.way === 'in' ? null : x.ends ? `They can pay until ${fullDay(x.ends)}.` : null;
    case 'waits':
      return x.ends
        ? say('Whoever has the link can collect it until {day}. After that it comes back to you.', {
            day: speech.date(fullDay(x.ends), x.ends, true),
          })
        : null;
    case 'collecting':
      return x.way === 'in'
        ? say('It is yours once the network confirms it. Until then it can still go back.')
        : say('It can’t be taken back any more.');
    case 'ended':
      return x.kind === 'link'
        ? say('No longer available: someone else collected it, or it went back to {name}.', { name: withOf(x, speech) })
        : null;
    default:
      return null;
  }
}
/** Under their own link, when they open it themselves: that it is theirs, and what became of it. */
export function ownLinkSays(x: PayItem, speech: Speech = ENGLISH): string {
  const when = x.state === 'collected' && x.collectedAt ? ` ${speech.date(dayOf(x.collectedAt), x.collectedAt)}` : '',
    means = meansOf(x, speech),
    state = x.state === 'collected' ? speech.say('Collected') : stateOf(x, speech)[0];
  return `${speech.say('This is your own link.')} ${state}${when}.${means ? ` ${means}` : ''}`;
}
/** Of a bill: who paid. A payment that is still on its way hasn't. */
export const hasPaid = (x: Pick<PayItem, 'state'>): boolean => x.state === 'arrived';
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
/** What a shop paid its supplier, and a link, which somebody may open who never saw this app: both are read in the language of the device. */
export const spokenThere = (x: PayItem | null | undefined): boolean => !!x?.supplier || x?.kind === 'link';
/** A label for a face that has no picture. */
export const moneyOf = (x: PayItem): string =>
  x.kind === 'bill' && x.got !== undefined
    ? `${short(x.got)} of ${short(owedOf(x))}`
    : `${x.way === 'in' && !x.may.includes('yes') && x.state === 'arrived' && x.kind !== 'ask' ? '+' : ''}${sum(x.amount)}`;
/** What the others owe of a bill in all. */
export const owedOf = (x: PayItem): Dec => sub(x.amount, x.mine ?? '0');
