/** What the review of a payment says and does, and what can be done about one that is under way: once, for the phone and for the Mac. */
import { noBetter, noLess } from '../../base/cents.ts';
import { useRef, useState } from 'react';
import { add, cmp, sub } from '../../base/dec.ts';
import type { Dec, Refused } from '../../plug.ts';
import type { Move } from '../../plug/money.ts';
import type { PayAct, PayDraft, PayItem, PayNow, PayOutcome, PayReviewed } from '../../plug/pay.ts';
import { useOn } from '../columns/kept.ts';
import { useDoor, useKnown, usePlug, useStep, type Step } from '../columns/kit.tsx';
import { useReview } from '../columns/sure.tsx';
import type { Page } from '../columns/trail.ts';
import { at as nameOf, capital, EVERY, fullDay, ownLinkSays, saysOf, short, sum, withOf } from './words.ts';

const toOf = (r: PayReviewed): string => withOf({ who: r.to, ...(r.once ? { once: r.once } : {}) });
/** What the review is called before and after the service has answered. */
export function titleOf(d: PayDraft, r: PayReviewed | null, items: readonly PayItem[] | null): string {
  if (d.do === 'link') return `A link with ${short(d.amount)}`;
  if (d.do === 'answer') {
    const x = items?.find((i) => i.id === d.item);
    return r ? `Pay ${toOf(r)} ${short(r.amount)}` : x ? `Pay ${withOf(x)} ${short(x.amount)}` : 'Pay what they ask';
  }
  // Whom the money goes to by now: the name they came with may be somebody's old one.
  return `Pay ${nameOf(r?.to ?? d.to)} ${short(d.amount)}${d.do === 'repeat' ? ` ${EVERY[d.every]}` : ''}`;
}
/** One of them, or a share of a bill among them. */
const partOf = (items: readonly PayItem[] | null, id: string): PayItem | undefined =>
  items?.flatMap((x) => [x, ...(x.parts ?? [])]).find((x) => x.id === id);
/** What is missing in the wallet for it. Null: nothing is, or nobody can say. */
export function useLack(amount: Dec | null): Dec | null {
  const most = useKnown(usePlug().pay?.now)?.most ?? null;
  return amount !== null && most !== null && cmp(amount, most) > 0 ? sub(amount, most) : null;
}
/** Where the dollars for a payment can come from: Spending first, which takes nothing for it, and else trading. */
export const SOURCES = [
  ['spending', 'Spending'],
  ['trading', 'trading'],
] as const;
const nameOfSource = (m: Move): string => (m.from.where === 'spending' ? 'Spending' : 'trading');
/** Dollars that left one of them for the wallet. The wallet can show them some seconds after they arrived, so until then they are still coming. */
export function useComing(): Move | undefined {
  const arrives = (m: Move): boolean =>
    m.state === 'moving' || m.state === 'asking' || (m.state === 'arrived' && Date.now() - (m.endedAt ?? 0) < 30_000);
  return useKnown(usePlug().money?.moves)?.find(
    (m) => m.asset === 'USDC' && SOURCES.some(([from]) => m.from.where === from) && m.to.where === 'wallet' && arrives(m),
  );
}
export const comes = (m: Move): string =>
  m.state === 'asking'
    ? `We are finding out whether your money left ${nameOfSource(m)}. Don’t bring it a second time.`
    : `${m.arrives === null ? 'Your money' : sum(m.arrives)} is on its way from ${nameOfSource(m)}. You can pay as soon as it is in your wallet.`;
/** What the form says instead of "you have too little" while the money for it is coming. */
export function useOnItsWay(lack: Dec | null): string | null {
  const coming = useComing();
  return lack !== null && coming ? comes(coming) : null;
}
/** A payment leaves from the wallet, and most people's dollars lie elsewhere: the form that brings over just what is missing, its fee included. Once it is on its way, nobody is asked to bring it again. */
export function useBring(lack: Dec | null, open: (page: Page) => void): Step | undefined {
  const money = usePlug().money,
    coming = useComing();
  if (lack === null || !money) return undefined;
  if (coming) return { words: 'See it on its way', start: async () => open({ k: 'move', id: coming.id }) };
  for (const [from, name] of SOURCES) {
    const move = (amount: Dec) => ({ do: 'move', asset: 'USDC', amount, from, to: 'wallet' }) as const,
      all = noLess(add(lack, money.preview(move(lack)).fee ?? '0'));
    if (money.preview(move(all)).problems.some((p) => p.weight === 'stops')) continue;
    return {
      words: `Bring ${short(all)} from ${name} first`,
      start: async () => open({ k: 'shift', from, to: 'wallet', amount: all }),
    };
  }
  return undefined;
}
/** What there is, to the cent below: interest comes in smaller parts than anybody pays with. */
const there = (of: Dec): string => sum(noBetter(of));
/** What there is to pay with, in one line. */
export const holds = ({ most, saved }: PayNow): string | null =>
  most === null ? null : saved ? `${there(most)} to pay with, ${there(saved)} of it earning in savings` : `${there(most)} in your wallet`;
/** The rows of a review: the same on the phone and on the Mac. `most`: what the wallet has now. */
export function factsOf(r: PayReviewed, most: Dec | null = null): readonly (readonly [string, string])[] {
  const [first, last] = [r.times?.[0], r.times?.at(-1)];
  return [
    [r.draft.do === 'link' ? 'In the link' : capital(`${toOf(r)} gets`), sum(r.amount)],
    ['It costs you', r.fee === null ? 'Not known' : cmp(r.fee, '0') === 0 ? 'Nothing extra' : sum(r.fee)],
    ...(r.times && first && last
      ? ([
          ['First', fullDay(first)],
          ['Last', fullDay(last)],
          [`All ${r.times.length} together`, r.total ? sum(r.total) : '–'],
        ] as const)
      : []),
    ...(r.draft.do !== 'link' ? [] : ([['Can be collected until', fullDay(r.ends)]] as const)),
    ...(r.saved
      ? ([
          ['Comes out of savings', sum(r.saved.out)],
          [r.times ? 'After the first' : 'After it', `${there(r.saved.cash)} in your wallet, ${there(r.saved.earning)} earning`],
        ] as const)
      : ([
          [
            `In your wallet${r.times ? ', after the first' : ''}`,
            r.have
              ? `${there(r.have.before)} → ${there(r.have.after)}`
              : most === null
                ? 'Not read right now'
                : `${there(most)} → ${there(cmp(r.amount, most) > 0 ? '0' : sub(most, r.amount))}`,
          ],
        ] as const)),
    ...(r.note ? ([['For', r.note]] as const) : []),
  ];
}
/** In one sentence, what they agree to. For somebody who never used a wallet. */
export function agreesTo(r: PayReviewed): string {
  const who = toOf(r);
  if (r.times)
    return `You allow ${r.times.length} payments of ${sum(r.amount)} to ${who}, one after the other, and nothing else. You can stop what hasn’t gone yet at any time.`;
  if (r.draft.do === 'link')
    return `You put ${sum(r.amount)} aside for whoever opens the link first. Send it only to who should have it. Until it is collected you can take it back.`;
  return `You allow one payment of ${sum(r.amount)} to ${who}, and nothing else. Once it has arrived, only ${who} can give it back.`;
}
/** All of a repeat isn't there yet. Null: it is, or nobody can say. */
export const tooLittle = (r: PayReviewed): string | null =>
  r.total && r.have && cmp(r.total, r.have.before) > 0
    ? 'There isn’t enough in your wallet for all of them yet. One that finds too little doesn’t go.'
    : null;
export const GOES = { read: null, sending: 'Being sent, no second press needed', sent: 'On its way' } as const;
/** On the button. It is on its way once the service has it, and not before. */
export const GOING = { sending: 'Being sent', sent: 'On its way' } as const;
/** What a press says when it ended without any answer. Nobody knows then whether it got out, so the words don't say that it didn't. */
export const noWord = (words: string) => (): PayOutcome => ({ result: 'unanswered', item: null, words });
export const ASKED_ONCE = 'No answer yet. Press again: nobody is asked twice.';
/** The press of the review, for the phone and the Mac. */
export function useSurePay(draft: PayDraft, done: (item: string) => void, open: (page: Page) => void) {
  const plug = usePlug(),
    pay = plug.pay!,
    step = useStep('wallet'),
    items = useKnown(pay.items),
    [state, put] = useState<'read' | 'sending' | 'sent'>('read'),
    [bad, fail] = useState<string | null>(null),
    /** The press ended without an answer, so nobody may say that nothing went out. */ [unsure, wonder] = useState(false),
    [given, give] = useState<readonly string[]>([]),
    once = useRef(false),
    look = useReview<PayDraft, PayReviewed>(draft, (d) => pay.review(d), state !== 'read', 0),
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
    most = useKnown(pay.now)?.most ?? null,
    ready = !!r && awake && !missing && !before.length && lack === null;
  // Gone back without a hold, by whatever way: nothing of it stays anywhere.
  useOn([JSON.stringify(draft), pay], () => () => pay.leave(draft));
  // What was missing is there now: the refusal of a moment ago is over.
  useOn([lack === null], () => {
    if (lack === null && no) look.again();
  });
  const go = (): void => {
    if (!r || once.current || !ready) return;
    once.current = true;
    put('sending');
    fail(null);
    navigator.vibrate?.(12);
    void pay
      .send(r, given)
      .catch(noWord('No answer yet. It may be on its way, so look at your payments before you send it again.'))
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
        wonder(o.result === 'unanswered');
        fail(o.words);
      });
  };
  return {
    /** A refused press takes the figures along: under "nothing was signed" nothing may stand as if it could still be held. */ r:
      bad === null ? r : null,
    no:
      bad ??
      (lack === null || most === null || wants === null
        ? no
        : coming
          ? comes(coming)
          : `Your wallet has ${there(most)}, and this needs ${sum(wants)}.`),
    most,
    waits,
    who: r?.to ?? ('to' in draft ? draft.to : (asked?.who ?? null)),
    step: look.retired
      ? look.step
      : bad !== null
        ? look.afresh
        : (bring ?? (no ? (step ?? (lack === null ? look.afresh : undefined)) : undefined)),
    state,
    unsure: bad !== null && unsure,
    ready,
    missing,
    before: bad === null ? before : [],
    given,
    agree: (id: string, on: boolean) => give((all) => (on ? [...all, id] : all.filter((x) => x !== id))),
    go,
    title: titleOf(draft, r, items),
  };
}
export const DOES: Record<Exclude<PayAct, 'yes' | 'again' | 'finish' | 'no for good'>, string> = {
  no: 'Say no',
  remind: 'Remind',
  hurry: 'Raise the fee',
  'take back': 'Take back',
  stop: 'Stop',
  drop: 'Leave it',
};
/** What a freeze kept back was never on its way, so there is nothing to stop. */
export const doesOf = (x: Pick<PayItem, 'heldBack'>, what: keyof typeof DOES): string =>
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
    once = useRef(false);
  return {
    busy,
    bad,
    async act(item, what) {
      if (once.current) return false;
      once.current = true;
      wait(`${item} ${what}`);
      fail(null);
      const words = await (
        what === 'again'
          ? pay.again(item).then((o) => (o.result === 'accepted' ? null : o.words))
          : pay.act(item, what).then((o) => ('refused' in o ? o.words : null))
      ).catch(() => 'No answer yet. Look here again in a moment.');
      once.current = false;
      wait(null);
      fail(words);
      return words === null;
    },
  };
}
export const usePayItem = (id: string): PayItem | null | undefined => {
  const items = useKnown(usePlug().pay?.items),
    elsewhere = useKnown(usePlug().pay?.elsewhere);
  if (!items) return undefined;
  for (const x of [...items, ...(elsewhere ?? [])]) {
    if (x.id === id) return x;
    const part = x.parts?.find((p) => p.id === id);
    if (part) return part;
  }
  return null;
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
    x = came?.item ?? null,
    // The person of their own link is whoever collected it, and never the one who sends.
    own = x?.way === 'out',
    who = came?.from ?? x?.who ?? null,
    // Whoever isn't signed in reads nothing of the link yet, and has this one thing to do.
    step = door ?? (x ? wallet : undefined);
  return {
    title: own ? saysOf(x).title : who ? `${nameOf(who)} sends you` : 'Money for you',
    who,
    x,
    can: !!came?.can && !busy,
    busy,
    step,
    /** What stands on the press. Null: there is nothing to press. */
    press: step ? step.words : x && (busy || came?.can) ? (busy ? 'One moment' : `Take ${short(x.amount)}`) : null,
    says: bad ?? (own ? ownLinkSays(x) : came?.words) ?? (came ? null : 'Reading the link.'),
    go(): void {
      if (!pay || !came?.can || once.current) return;
      once.current = true;
      wait(true);
      fail(null);
      void pay
        .collect()
        .catch(noWord('No answer yet. Look here again in a moment.'))
        .then((o) => {
          once.current = false;
          wait(false);
          if (o.result === 'accepted') done(o.item);
          else fail(o.words);
        });
    },
  };
}
export const COLLECTS = 'It goes to your wallet here. It costs you nothing, and nothing else is allowed by it.';
