/** What the review of a payment says and does, and what can be done about one that is under way: once, for the phone and for the Mac. */
import { useRef, useState } from 'react';
import { add, cmp, round, sub } from '../../base/dec.ts';
import type { Dec, Refused } from '../../plug.ts';
import type { PayAct, PayDraft, PayItem, PayReviewed } from '../../plug/pay.ts';
import { useKnown, usePlug, useStep, type Step } from '../columns/kit.tsx';
import { useReview } from '../columns/sure.tsx';
import type { Page } from '../columns/trail.ts';
import { at as nameOf, EVERY, fullDay, short, sum } from './words.ts';

/** What the review is called before and after the service has answered. */
export function titleOf(d: PayDraft, r: PayReviewed | null, items: readonly PayItem[] | null): string {
  if (d.do === 'link') return `A link with ${short(d.amount)}`;
  if (d.do === 'answer') {
    const x = items?.find((i) => i.id === d.item);
    return r ? `Pay ${nameOf(r.to)} ${short(r.amount)}` : x ? `Pay ${nameOf(x.who)} ${short(x.amount)}` : 'Pay what they ask';
  }
  return `Pay ${nameOf(d.to)} ${short(d.amount)}${d.do === 'repeat' ? ` ${EVERY[d.every]}` : ''}`;
}
/** What is missing in the wallet for it. Null: nothing is, or nobody can say. */
export function useLack(amount: Dec | null): Dec | null {
  const most = useKnown(usePlug().pay?.now)?.most ?? null;
  return amount !== null && most !== null && cmp(amount, most) > 0 ? sub(amount, most) : null;
}
/** Most people's dollars lie in trading, and a payment leaves from the wallet: the form that brings over just what is missing, its fee included. */
export function useBring(lack: Dec | null, open: (page: Page) => void): Step | undefined {
  const money = usePlug().money;
  if (lack === null || !money) return undefined;
  const move = (amount: Dec) => ({ do: 'move', asset: 'USDC', amount, from: 'trading', to: 'wallet' }) as const,
    all = round(add(lack, money.preview(move(lack)).fee ?? '0'), 2, 'ceil');
  if (money.preview(move(all)).problems.some((p) => p.weight === 'stops')) return undefined;
  return {
    words: `Bring ${short(all)} from trading first`,
    start: async () => open({ k: 'shift', from: 'trading', to: 'wallet', amount: all }),
  };
}
/** The rows of a review: the same on the phone and on the Mac. `most`: what the wallet has now. */
export function factsOf(r: PayReviewed, most: Dec | null = null): readonly (readonly [string, string])[] {
  const last = r.times?.at(-1);
  return [
    [r.to ? `${nameOf(r.to)} gets` : 'In the link', sum(r.amount)],
    ['It costs you', r.fee === null ? 'Not known' : cmp(r.fee, '0') === 0 ? 'Nothing extra' : sum(r.fee)],
    ...(r.times && last
      ? ([
          ['First', 'Now'],
          ['Last', fullDay(last)],
          [`All ${r.times.length} together`, r.total ? sum(r.total) : '–'],
        ] as const)
      : []),
    ...(r.to ? [] : ([['Can be collected until', fullDay(r.ends)]] as const)),
    [
      r.times ? 'In your wallet, after the first' : 'In your wallet',
      r.have
        ? `${sum(r.have.before)} → ${sum(r.have.after)}`
        : most === null
          ? 'Not read right now'
          : cmp(r.amount, most) > 0
            ? `${sum(most)}, and it needs ${sum(r.amount)}`
            : `${sum(most)} → ${sum(sub(most, r.amount))}`,
    ],
    ...(r.note ? ([['For', r.note]] as const) : []),
  ];
}
/** In one sentence, what they agree to. For somebody who never used a wallet. */
export function agreesTo(r: PayReviewed): string {
  const who = nameOf(r.to);
  if (r.times)
    return `You allow ${r.times.length} payments of ${sum(r.amount)} to ${who}, one after the other, and nothing else. You can stop what hasn’t gone yet at any time.`;
  if (!r.to)
    return `You put ${sum(r.amount)} aside for whoever opens the link first. Send it only to who should have it. Until it is collected you can take it back.`;
  return `You allow one payment of ${sum(r.amount)} to ${who}, and nothing else. Once it has arrived, only ${who} can give it back.`;
}
/** All of a repeat isn't there yet. Null: it is, or nobody can say. */
export const tooLittle = (r: PayReviewed): string | null =>
  r.total && r.have && cmp(r.total, r.have.before) > 0
    ? 'There isn’t enough in your wallet for all of them yet. One that finds too little doesn’t go.'
    : null;
export const GOES = { read: null, sending: 'On its way, no second press needed', sent: 'On its way' } as const;
/** The press of the review, for the phone and the Mac. */
export function useSurePay(draft: PayDraft, done: (item: string) => void, open: (page: Page) => void) {
  const plug = usePlug(),
    pay = plug.pay!,
    step = useStep('wallet'),
    items = useKnown(pay.items),
    [state, put] = useState<'read' | 'sending' | 'sent'>('read'),
    [bad, fail] = useState<string | null>(null),
    [given, give] = useState<readonly string[]>([]),
    once = useRef(false),
    look = useReview<PayDraft, PayReviewed>(draft, (d) => pay.review(d), state !== 'read', 0),
    { r, no, awake, waits } = look,
    missing = r?.must.some((m) => !given.includes(m.id)) ?? false,
    /** Another one to the same person is still open: it comes first, and going on is a press of its own. */
    before = r && !given.includes('pay anyway') ? r.open : [],
    lack = useLack(r?.amount ?? null),
    bring = useBring(lack, open),
    most = useKnown(pay.now)?.most ?? null,
    ready = !!r && awake && !missing && !before.length && lack === null;
  const go = (): void => {
    if (!r || once.current || !ready) return;
    once.current = true;
    put('sending');
    fail(null);
    navigator.vibrate?.(12);
    void pay.send(r, given).then((o) => {
      // Also without an answer it goes on there: the page of it says that nobody is certain, and nothing here can be pressed a second time.
      if (o.result !== 'refused') {
        put('sent');
        done(o.item);
        return;
      }
      once.current = false;
      put('read');
      fail(o.words);
    });
  };
  return {
    r,
    no: bad ?? no ?? (lack === null ? null : 'There isn’t enough in your wallet for it.'),
    most,
    waits,
    step: look.retired ? look.step : no ? step : bring,
    state,
    ready,
    missing,
    before,
    given,
    agree: (id: string, on: boolean) => give((all) => (on ? [...all, id] : all.filter((x) => x !== id))),
    go,
    title: titleOf(draft, r, items),
  };
}
export const DOES: Record<Exclude<PayAct, 'yes' | 'again' | 'finish' | 'no for good'>, string> = {
  no: 'Say no',
  remind: 'Remind',
  'take back': 'Take back',
  stop: 'Stop',
};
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
      const o: { ok: true } | Refused = await (
        what === 'again'
          ? pay.again(item).then((x) => (x.result === 'refused' ? { refused: x.code, words: x.words } : { ok: true as const }))
          : pay.act(item, what)
      ).catch(() => ({ refused: 'next.no_answer', words: 'No answer yet. Look here again in a moment.' }));
      once.current = false;
      wait(null);
      if ('refused' in o) fail(o.words);
      return !('refused' in o);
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

/** The page of a link that came: who it is from, how much, and one press. */
export function useCollect(done: (item: string) => void) {
  const pay = usePlug().pay,
    came = useKnown(pay?.came),
    step = useStep('wallet'),
    [busy, wait] = useState(false),
    [bad, fail] = useState<string | null>(null),
    once = useRef(false),
    x = came?.item ?? null,
    who = came?.from ?? x?.who ?? null;
  return {
    title: who ? `${nameOf(who)} sends you` : 'Money for you',
    who,
    x,
    can: !!came?.can && !busy,
    busy,
    step,
    says: bad ?? came?.words ?? (came ? null : 'Reading the link.'),
    go(): void {
      if (!pay || !came?.can || once.current) return;
      once.current = true;
      wait(true);
      fail(null);
      void pay.collect().then((o) => {
        once.current = false;
        wait(false);
        if (o.result === 'accepted') done(o.item);
        else fail(o.words);
      });
    },
  };
}
export const COLLECTS = 'It goes to your wallet here. It costs you nothing, and nothing else is allowed by it.';
