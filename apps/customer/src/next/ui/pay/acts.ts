/** What the review of a payment says and does, and what can be done about one that is under way: once, for the phone and for the Mac. */
import { noBetter, noLess } from '../../base/cents.ts';
import { useEffect, useRef, useState } from 'react';
import { add, cmp, sub } from '../../base/dec.ts';
import type { Dec } from '../../plug.ts';
import type { Move } from '../../plug/money.ts';
import type { PayAct, PayDraft, PayItem, PayNow, PayOutcome, PayReviewed } from '../../plug/pay.ts';
import { ENGLISH, useSpeech, type Plain, type Speech } from '../../speech/speech.ts';
import { useOn } from '../columns/kept.ts';
import { useKnown, usePlug, type Step } from '../columns/kit.tsx';
import { useDoor, useStep } from '../columns/pieces.tsx';
import { useReview } from '../columns/sure.tsx';
import type { Page } from '../columns/trail.ts';
import { limitWords, overLimit, useRaise } from './limit-words.ts';
import { at as nameOf, capital, EVERY, fullDay, saysOf, short, sum, timesOf, withOf } from './words.ts';
import { dayOf, ownLinkSays } from './more-words.ts';

const toOf = (r: PayReviewed, speech: Speech = ENGLISH): string => withOf({ who: r.to, ...(r.once ? { once: r.once } : {}) }, speech);
/** What the review is called before and after the service has answered. */
export function titleOf(d: PayDraft, r: PayReviewed | null, items: readonly PayItem[] | null, { say, money }: Speech = ENGLISH): string {
  if (d.do === 'link') return say('A link with {amount}', { amount: money(short(d.amount)) });
  if (d.do === 'answer') {
    const x = items?.find((i) => i.id === d.item);
    return r ? `Pay ${toOf(r)} ${short(r.amount)}` : x ? `Pay ${withOf(x)} ${short(x.amount)}` : 'Pay what they ask';
  }
  // Whom the money goes to by now: the name they came with may be somebody's old one.
  const pays = say('Pay {name} {amount}', { name: nameOf(r?.to ?? d.to), amount: money(short(d.amount)) });
  return d.do === 'repeat' ? `${pays} ${say(EVERY[d.every])}` : pays;
}
/** One of them, or a share of a bill among them. */
const partOf = (items: readonly PayItem[] | null, id: string): PayItem | undefined =>
  items?.flatMap((x) => [x, ...(x.parts ?? [])]).find((x) => x.id === id);
/** What is missing in the wallet for it. Null: nothing is, nobody can say, or their limit refuses so much anyway, and then nothing that is brought helps. */
export function useLack(amount: Dec | null): Dec | null {
  const now = useKnown(usePlug().pay?.now),
    // What is brought lands in the wallet that is open, which is of no use where that one pays nobody.
    most = now?.cant ? null : (now?.most ?? null);
  return amount !== null && most !== null && !overLimit(now!, amount) && cmp(amount, most) > 0 ? sub(amount, most) : null;
}
/** Where the dollars for a payment can come from: Spending first, which takes nothing for it, and else trading. */
export const SOURCES = [
  ['spending', 'Spending'],
  ['trading', 'trading'],
] as const;
const nameOfSource = (m: Move): string => (m.from.where === 'spending' ? 'Spending' : 'trading');
/** It never takes longer than this to read the wallet again. Nobody hears after that that money comes which is there. */
const READS_MS = 15_000;
/** A transfer that somebody saw coming: what there was to pay with then, and when Money had it in its place. */
interface Seen {
  readonly id: string;
  readonly had: Dec | null;
  readonly goneAt: number | null;
  readonly over?: true;
}
/**
 * Dollars that left one of them for the wallet and aren't in it yet. What there is to pay with is a reading apart from Money's, and either can be first: once it
 * has risen by them they are there, whatever a list says. Where Money has them in their place it is asked for at once, and until it has come they count as
 * coming, so nobody brings them twice.
 */
export function useComing(): Move | undefined {
  const { money, pay } = usePlug(),
    most = useKnown(pay?.now)?.most ?? null,
    moves = useKnown(money?.moves),
    [last, follow] = useState<Seen | null>(null),
    theirs = moves?.filter((m) => m.asset === 'USDC' && SOURCES.some(([from]) => m.from.where === from) && m.to.where === 'wallet'),
    out = theirs?.find((m) => m.state === 'asking' || (m.state === 'moving' && !m.landed)),
    has = (m: Move): boolean =>
      most !== null && last?.id === m.id && last.had !== null && cmp(sub(most, last.had), m.arrives ?? '0.01') >= 0,
    isBehind = (m: Move): boolean => {
      if ((m.state !== 'arrived' && !m.landed) || has(m)) return false;
      if (last?.id === m.id) return !last.over;
      // It landed before anybody looked here.
      return Date.now() - (m.endedAt ?? 0) < READS_MS && (most === null || cmp(most, m.arrives ?? '0.01') < 0);
    },
    id = out?.id,
    isRead = !!moves;
  useEffect(() => {
    if (id)
      follow((was) =>
        was?.id === id && was.goneAt === null && (was.had !== null || most === null) ? was : { id, had: most, goneAt: null },
      );
    else if (isRead && last?.goneAt === null) {
      follow({ ...last, goneAt: Date.now() });
      pay?.reread();
    }
  }, [id, isRead, last, most, pay]);
  const goneAt = last?.over ? null : (last?.goneAt ?? null);
  useEffect(() => {
    if (goneAt === null) return undefined;
    const timer = setTimeout(() => follow((was) => was && { ...was, over: true }), goneAt + READS_MS - Date.now());
    return () => clearTimeout(timer);
  }, [goneAt]);
  return out && !has(out) ? out : theirs?.find(isBehind);
}
export const comes = (m: Move, { say, money }: Speech = ENGLISH): string => {
  const place = nameOfSource(m);
  return m.state === 'asking'
    ? say('Not confirmed yet whether your money left {place}. Don’t move it again.', { place })
    : m.arrives === null
      ? say('Your money is on its way from {place}. You can pay as soon as it is in your wallet.', { place })
      : say('{amount} is on its way from {place}. You can pay as soon as it is in your wallet.', { amount: money(sum(m.arrives)), place });
};
/** A step that another part of the app offers, which names it in English. */
export const inWords = (step: Step | undefined, { heard }: Speech): Step | undefined => step && { ...step, words: heard(step.words) };
/** What the form says instead of "you have too little" while the money for it is coming. */
export function useOnItsWay(lack: Dec | null): string | null {
  const coming = useComing(),
    speech = useSpeech();
  return lack !== null && coming ? comes(coming, speech) : null;
}
/** A payment leaves from the wallet, and most people's dollars lie elsewhere: the form that brings over just what is missing, its fee included. Once it is on its way, nobody is asked to bring it again. */
export function useBring(lack: Dec | null, open: (page: Page) => void): Step | undefined {
  const money = usePlug().money,
    speech = useSpeech(),
    coming = useComing();
  if (lack === null || !money) return undefined;
  if (coming) return { words: speech.say('See it on its way'), start: async () => open({ k: 'move', id: coming.id }) };
  for (const [from, name] of SOURCES) {
    const move = (amount: Dec) => ({ do: 'move', asset: 'USDC', amount, from, to: 'wallet' }) as const,
      all = noLess(add(lack, money.preview(move(lack)).fee ?? '0'));
    if (money.preview(move(all)).problems.some((p) => p.weight === 'stops')) continue;
    return {
      words: speech.say('Bring {amount} from {place} first', { amount: speech.money(short(all)), place: name }),
      start: async () => open({ k: 'shift', from, to: 'wallet', amount: all }),
    };
  }
  return undefined;
}
/** What there is, to the cent below: interest comes in smaller parts than anybody pays with. */
const there = (of: Dec): string => sum(noBetter(of));
/** What there is to pay with, in one line, or what the wallet they brought needs first. */
export const holds = ({ most, saved, brought, cant, connects }: PayNow, { say, money, heard }: Speech = ENGLISH): string | null =>
  cant
    ? heard(cant)
    : most === null
      ? null
      : brought
        ? say('{amount} in {wallet}', { amount: money(there(most)), wallet: brought }) +
          (connects ? `. ${say('{wallet} asks twice the first time: to connect it, and to pay.', { wallet: brought })}` : '')
        : saved
          ? say('{amount} to pay with, {saved} of it earning in savings', { amount: money(there(most)), saved: money(there(saved)) })
          : say('{amount} in your wallet', { amount: money(there(most)) });
/** The rows of a review: the same on the phone and on the Mac. `most`: what the wallet has now. */
export function factsOf(r: PayReviewed, most: Dec | null = null, speech: Speech = ENGLISH): readonly (readonly [string, string])[] {
  const [first, last] = [r.times?.[0], r.times?.at(-1)],
    { say, money } = speech,
    has = (of: Dec): string => money(there(of));
  return [
    [r.draft.do === 'link' ? say('In the link') : capital(say('{name} gets', { name: toOf(r, speech) })), money(sum(r.amount))],
    [say('It costs you'), r.fee === null ? say('Not known') : cmp(r.fee, '0') === 0 ? say('Nothing extra') : money(sum(r.fee))],
    ...(r.times && first && last
      ? ([
          ['First', fullDay(first)],
          ['Last', fullDay(last)],
          [`All ${r.times.length} together`, r.total ? sum(r.total) : '–'],
        ] as const)
      : []),
    ...(r.draft.do !== 'link' ? [] : ([[say('Can be collected until'), speech.date(fullDay(r.ends), r.ends, true)]] as const)),
    ...(r.saved
      ? ([
          [say('Comes out of savings'), money(sum(r.saved.out))],
          [
            r.times ? 'After the first' : say('After it'),
            say('{cash} in your wallet, {earning} earning', { cash: has(r.saved.cash), earning: has(r.saved.earning) }),
          ],
        ] as const)
      : ([
          [
            r.times ? 'In your wallet, after the first' : r.from ? say('In {wallet}', { wallet: r.from }) : say('In your wallet'),
            r.have
              ? `${has(r.have.before)} → ${has(r.have.after)}`
              : most === null
                ? say('Not read right now')
                : `${has(most)} → ${has(cmp(r.amount, most) > 0 ? '0' : sub(most, r.amount))}`,
          ],
        ] as const)),
    ...(r.note ? ([[say('For'), r.note]] as const) : []),
  ];
}
/** In one sentence, what they agree to. For somebody who never used a wallet. */
export function agreesTo(r: PayReviewed, speech: Speech = ENGLISH): string {
  const who = toOf(r, speech),
    what = { amount: speech.money(sum(r.amount)) };
  if (r.times)
    return `You allow ${r.times.length} payments of ${sum(r.amount)} to ${who}, one after the other, and nothing else. You can stop what hasn’t gone yet at any time.`;
  if (r.draft.do === 'link')
    return speech.say(
      'You put {amount} aside for whoever opens the link first. Send it only to who should have it. Until it is collected you can take it back.',
      what,
    );
  return speech.say('You allow one payment of {amount} to {name}, and nothing else. Once it has arrived, only {name} can give it back.', {
    ...what,
    name: who,
  });
}
/** All of a repeat isn't there yet. Null: it is, or nobody can say. */
export const tooLittle = (r: PayReviewed): string | null =>
  r.total && r.have && cmp(r.total, r.have.before) > 0
    ? 'Your balance doesn’t cover all of them yet. A payment without enough balance is skipped.'
    : null;
export const GOES = { read: null, sending: 'Sending. Don’t press again', sent: 'On its way' } as const;
/** On the button. It is on its way once the service has it, and not before. */
export const GOING = { sending: 'Being sent', sent: 'On its way' } as const;
/** What a press says when it ended without any answer. Nobody knows then whether it got out, so the words don't say that it didn't. */
export const noWord = (words: string) => (): PayOutcome => ({ result: 'unanswered', item: null, words });
export const ASKED_ONCE = 'No response yet. Press again: nobody is asked twice.';
/** The press of the review, for the phone and the Mac. */
export function useSurePay(draft: PayDraft, done: (item: string) => void, open: (page: Page) => void) {
  const plug = usePlug(),
    pay = plug.pay!,
    step = useStep('wallet'),
    speech = useSpeech(),
    { say, money } = speech,
    items = useKnown(pay.items),
    [state, put] = useState<'read' | 'sending' | 'sent'>('read'),
    [bad, fail] = useState<string | null>(null),
    /** The press ended without an answer, so nobody may say that nothing went out. */ [unsure, wonder] = useState(false),
    [given, give] = useState<readonly string[]>([]),
    once = useRef(false),
    look = useReview<PayDraft, PayReviewed>(
      draft,
      // Why it can't be reviewed is said by its code, before it is only words.
      async (d) => {
        const is = await pay.review(d);
        return 'refused' in is ? { ...is, words: speech.no(is.refused, is.words) } : is;
      },
      state !== 'read',
      0,
    ),
    { r, no, awake, waits } = look,
    missing = r?.must.some((m) => !given.includes(m.id)) ?? false,
    /** Another one to the same person is still open: it comes first, and going on is a press of its own. */
    before = r && !given.includes('pay anyway') ? r.open : [],
    asked = draft.do === 'answer' ? (partOf(items, draft.item) ?? null) : null,
    wants = r?.amount ?? ('amount' in draft ? draft.amount : (asked?.amount ?? null)),
    // The service refuses what the wallet hasn't got, so this is known without its answer.
    lack = useLack(state === 'read' && !asked?.setAside ? wants : null),
    bring = useBring(lack, open),
    coming = useComing(),
    now = useKnown(pay.now),
    { most = null, brought: name, shut, cant } = now ?? {},
    /** More than their limit lets go: said from the same figures as in the form, and with the way to a higher one. */
    counted = state === 'read' && !asked?.setAside ? wants : null,
    over = now && counted !== null && overLimit(now, counted) ? limitWords(now, speech, counted) : null,
    raise = useRaise(counted),
    /** The wallet that was to pay isn't connected any more. What was read stays, and can be held again once that one is open. */
    cut = shut && state === 'read' ? cant : undefined,
    ready = !!r && !cut && awake && !missing && !before.length && lack === null && over === null;
  // Gone back without a hold, by whatever way: nothing of it stays anywhere.
  useOn([JSON.stringify(draft), pay], () => () => pay.leave(draft));
  // What was missing is there now: the refusal of a moment ago is over.
  useOn([lack === null && over === null], () => {
    if (lack === null && over === null && no) look.again();
  });
  // It was refused because that wallet wasn't open.
  useOn([!cut], () => {
    if (!cut && no) look.again();
  });
  const go = (): void => {
    if (!r || once.current || !ready) return;
    once.current = true;
    put('sending');
    fail(null);
    navigator.vibrate?.(12);
    void pay
      .send(r, given)
      .catch(noWord('No response yet. It may be on its way, so check your payments before you send it again.'))
      .then((o) => {
        // Also without an answer it goes on there: the page of it says that nobody is certain, and nothing here can be pressed a second time.
        const item = o.result === 'refused' ? null : o.item;
        if (item !== null) {
          put('sent');
          done(item);
        }
        if (item !== null || o.result === 'accepted') return;
        once.current = false;
        put('read');
        const unsure = o.result === 'unanswered';
        wonder(unsure);
        fail(
          unsure
            ? speech.heard(o.words, 'No response yet. It may be on its way, so check your payments before you send it again.')
            : speech.no(o.code, o.words),
        );
      });
  };
  return {
    /** A refused press takes the figures along: under "nothing was signed" nothing may stand as if it could still be held. */ r:
      bad === null ? r : null,
    no:
      bad ??
      over ??
      (lack === null || most === null || wants === null
        ? no
        : coming
          ? comes(coming, speech)
          : name
            ? say('{wallet} has {has}, and this needs {needs}.', { wallet: name, has: money(there(most)), needs: money(sum(wants)) })
            : say('Your wallet has {has}, and this needs {needs}.', { has: money(there(most)), needs: money(sum(wants)) })),
    most,
    // Without that wallet nothing is read any more, and why stands beside the way on.
    waits: cut && !unsure ? say('Nothing was sent.') : speech.heard(waits, 'One moment…'),
    who: r?.to ?? ('to' in draft ? draft.to : (asked?.who ?? null)),
    step: inWords(
      look.retired
        ? look.step
        : bad !== null
          ? look.afresh
          : (raise ?? bring ?? (no ? (step ?? (lack === null ? look.afresh : undefined)) : undefined)),
      speech,
    ),
    state,
    cut,
    unsure: bad !== null && unsure,
    ready,
    missing,
    before: bad === null ? before : [],
    given,
    agree: (id: string, on: boolean) => give((all) => (on ? [...all, id] : all.filter((x) => x !== id))),
    go,
    title: titleOf(draft, r, items, speech),
  };
}
export const DOES: Record<Exclude<PayAct, 'yes' | 'again' | 'finish' | 'no for good'>, Plain> = {
  no: 'Say no',
  remind: 'Remind',
  hurry: 'Raise the fee',
  'take back': 'Take back',
  stop: 'Stop',
  drop: 'Leave it',
};
/** What a freeze kept back was never on its way, so there is nothing to stop. */
export const doesOf = (x: Pick<PayItem, 'heldBack'>, what: keyof typeof DOES): Plain =>
  what === 'stop' && x.heldBack ? DOES.drop : DOES[what];
/** One press, sent once; what came back stands under it. */
export function useAct(): {
  busy: string | null;
  bad: string | null;
  act(item: string, what: Exclude<PayAct, 'yes' | 'finish'>): Promise<boolean>;
} {
  const pay = usePlug().pay!,
    [busy, wait] = useState<string | null>(null),
    [bad, fail] = useState<string | null>(null),
    speech = useSpeech(),
    once = useRef(false);
  return {
    busy,
    bad,
    async act(item, what) {
      if (once.current) return false;
      once.current = true;
      wait(`${item} ${what}`);
      fail(null);
      const no: readonly [code: string, words: string] | null = await (
        what === 'again'
          ? pay
              .again(item)
              .then((o) => (o.result === 'accepted' ? null : ([o.result === 'refused' ? o.code : 'next.no_answer', o.words] as const)))
          : pay.act(item, what).then((o) => ('refused' in o ? ([o.refused, o.words] as const) : null))
      ).catch(() => ['next.no_answer', 'No response yet. Check again in a moment.'] as const);
      once.current = false;
      wait(null);
      fail(no && speech.no(...no));
      return no === null;
    },
  };
}
export const usePayItem = (id: string): PayItem | null | undefined => {
  const items = useKnown(usePlug().pay?.items),
    elsewhere = useKnown(usePlug().pay?.elsewhere),
    readsOn = usePlug().pay?.elsewhere.read().is === 'loading';
  if (!items) return undefined;
  const all = [...items, ...(elsewhere ?? [])],
    one = all.find((x) => x.id === id) ?? all.flatMap((x) => [...(x.parts ?? []), ...timesOf(x)]).find((x) => x.id === id);
  // What was made on another device is read a moment later, and until then nobody can say that it is gone.
  return one ?? (readsOn ? undefined : null);
};

/** The page of a link that came: who it is from, how much, and one press. Its maker reads there what became of it. */
export function useCollect(done: (item: string) => void) {
  const pay = usePlug().pay,
    came = useKnown(pay?.came),
    door = useDoor(),
    wallet = useStep('wallet'),
    [busy, wait] = useState(false),
    [bad, fail] = useState<string | null>(null),
    once = useRef(false),
    speech = useSpeech(),
    { say } = speech,
    x = came?.item ?? null,
    // The person of their own link is whoever collected it, and never the one who sends.
    own = x?.way === 'out',
    who = came?.from ?? x?.who ?? null,
    // Whoever isn't signed in reads nothing of the link yet, and has this one thing to do.
    step = inWords(door ?? (x ? wallet : undefined), speech),
    /** The engine says it in English, with the time of a link that was collected inside it. */
    words =
      speech.lang !== 'en' && came?.words && x?.way === 'in' && x.collectedAt
        ? say('You collected it: {day}. It is in your wallet.', { day: speech.date(dayOf(x.collectedAt), x.collectedAt) })
        : came?.words && speech.heard(came.words, 'We can’t check right now whether it can still be collected.');
  return {
    title: own ? saysOf(x, speech).title : who ? say('{name} sends you', { name: nameOf(who) }) : say('Money for you'),
    who,
    x,
    can: !!came?.can && !busy,
    busy,
    step,
    /** What stands on the press. Null: there is nothing to press. */
    press: step
      ? step.words
      : x && (busy || came?.can)
        ? say(busy ? 'One moment' : 'Take {amount}', { amount: speech.money(short(x.amount)) })
        : null,
    says: bad ?? (own ? ownLinkSays(x, speech) : words) ?? (came ? null : say('Reading the link.')),
    go(): void {
      if (!pay || !came?.can || once.current) return;
      once.current = true;
      wait(true);
      fail(null);
      void pay
        .collect()
        .catch(noWord('No response yet. Check again in a moment.'))
        .then((o) => {
          once.current = false;
          wait(false);
          if (o.result === 'accepted') done(o.item);
          else
            fail(o.result === 'refused' ? speech.no(o.code, o.words) : speech.heard(o.words, 'No response yet. Check again in a moment.'));
        });
    },
  };
}
export const COLLECTS = 'It goes to your wallet here. It costs you nothing, and nothing else is allowed by it.';
