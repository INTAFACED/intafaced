/** What is said about a payment once somebody opens it, or writes one. What its line says is in `words.ts`. */
import { dateWords, timeWords } from '../../base/locale.ts';
import type { Payee, PayItem, PayReviewed } from '../../plug/pay.ts';
import { ENGLISH, type Speech } from '../../speech/speech.ts';
import { capital, withOf, NOT_GONE, fullDay, sum, EVERY, at, wentOf, short, isKept, stateOf } from './words.ts';

/** The service won't ask or pay under a name that is somebody else's than the last time, until that was seen. */
export const NAME_CHANGED = 'personal_pay.name_changed';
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
export const whoSees = (x: Pick<PayItem, 'who' | 'once'>): string => capital(withOf(x));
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
export const dayOf = (when: number): string =>
  new Date(when).toDateString() === new Date().toDateString()
    ? timeWords(when, { hour: '2-digit', minute: '2-digit' })
    : dateWords(when, { day: 'numeric', month: 'short' });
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
/** Before somebody is paid: that the wallet isn't the one of last time, and that they have the money they ask for already. Nothing has to be agreed to. */
export function tellsOf(r: PayReviewed, speech: Speech = ENGLISH): readonly string[] {
  const { say, money, date } = speech,
    { otherWallet: other, sentAlready: sent } = r,
    // The dots stay with the end they stand for, where a line breaks.
    end = (of: string): string => `\u2060${of}`,
    name = withOf({ who: r.to, ...(r.once ? { once: r.once } : {}) }, speech);
  return [
    ...(other
      ? [
          other.here
            ? say(
                'Different wallet: …{is}. From this device you last paid {name} at …{was}. Check with them by phone or in person first.',
                {
                  name,
                  is: end(other.is),
                  was: end(other.was),
                },
              )
            : say('Different wallet: …{is}. You last paid {name} at …{was}. Check with them by phone or in person first.', {
                name,
                is: end(other.is),
                was: end(other.was),
              }),
        ]
      : []),
    ...(sent
      ? [
          say('You already sent them {amount} on {day}, {time}.', {
            amount: money(sum(sent.amount)),
            day: date(dateWords(sent.at, { day: 'numeric', month: 'short' }), sent.at),
            time: timeWords(sent.at, { hour: '2-digit', minute: '2-digit' }),
          }),
        ]
      : []),
  ];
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
      : x.heldFor && !x.final
        ? until
          ? say(
              'Nothing was sent, and this one never goes out. Its amount counts in your limit until you leave it, or until shortly after {day}. Leave it, then make a new payment.',
              { day: until },
            )
          : say(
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
        ? `${say('The connection broke.')} ${mayStill ?? say('It never got through.')} ${say('Retrying sends the same payment, so it can’t go out twice.')}${
            x.may.includes('drop') ? ` ${say('Or leave it, and it never goes out.')}` : ''
          }`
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
/** What a shop paid its supplier, and a link, which somebody may open who never saw this app: both are read in the language of the device. */
export const spokenThere = (x: PayItem | null | undefined): boolean => !!x?.supplier || x?.kind === 'link';
