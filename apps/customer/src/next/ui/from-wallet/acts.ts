/** The review of an order from somebody's own wallet, and what can be done about one that is under way: once, for the phone and for the Mac. */
import { useEffect, useRef, useState } from 'react';
import type { Dec, Refused } from '../../plug.ts';
import type { Permit, Put, WalletAct, WalletAsk, WalletOrder, WalletOutcome, WalletReviewed } from '../../plug/from-wallet.ts';
import { useKnown, usePlug } from '../columns/kit.tsx';
import { useStep } from '../columns/pieces.tsx';
import { useReview } from '../columns/sure.tsx';
import { holds } from './words.ts';

/** What one ETH costs, to say a network's fee in dollars. Null: nobody knows right now, and then it is said in ETH. */
export function useFuelPrice(): Dec | null {
  const plug = usePlug(),
    market = useKnown(plug.daily?.asset('ETH'))?.main;
  return useKnown(market ? plug.quote(market) : undefined)?.mark ?? null;
}
const NO_WORD = 'No response yet. It may already be placed, so check your orders before you place it again.';
/** The press of the review. `asks`: what the wallet is asked at this moment. */
export function useSureWallet(ask: WalletAsk, done: (item: string) => void) {
  const it = usePlug().fromWallet!,
    step = useStep('wallet'),
    [state, put] = useState<'read' | 'sending' | 'sent'>('read'),
    [asks, tell] = useState<string | null>(null),
    [bad, fail] = useState<string | null>(null),
    /** The press ended without an answer, so nobody may say that nothing went out. */ [unsure, wonder] = useState(false),
    [anyway, goOn] = useState(false),
    once = useRef(false),
    look = useReview<WalletAsk, WalletReviewed>(ask, (a) => it.review(a), state !== 'read', 0),
    { r, no, awake, waits } = look,
    /** The same order from before is still open: it comes first, and going on is a press of its own. */
    before = r && !anyway ? r.open : [],
    ready = !!r && awake && !r.stop && !before.length;
  const go = (): void => {
    if (!r || once.current || !ready) return;
    once.current = true;
    put('sending');
    fail(null);
    navigator.vibrate?.(12);
    void it
      .send(r, anyway ? ['order anyway'] : [], (words) => tell(words))
      // It ended without saying how. Whether it got out is known only to the list of their orders, which the next review reads again.
      .catch((): WalletOutcome => ({ result: 'unanswered', item: null, words: NO_WORD }))
      .then((o) => {
        // Also without an answer it goes on there: its page says that nobody is certain, and nothing here can be pressed a second time.
        if (o.item && o.result !== 'refused') put('sent');
        // Whoever went back stays where they are. What is left of it is on the list of their orders.
        const goes = o.item && !(o.result === 'refused' && o.code === 'next.left') ? o.item : null;
        if (goes) done(goes);
        if (goes || o.result === 'accepted') return;
        once.current = false;
        put('read');
        tell(null);
        wonder(o.result === 'unanswered');
        fail(o.words);
      });
  };
  return {
    /** A refused press takes the figures along: under "nothing was signed" nothing may stand as if it could still be held. */ r:
      bad === null ? r : null,
    no: bad ?? no ?? r?.stop ?? null,
    waits,
    step: look.retired ? look.step : bad !== null ? look.afresh : no ? (step ?? look.afresh) : undefined,
    state,
    unsure: bad !== null && unsure,
    asks,
    ready,
    before: bad === null ? before : [],
    goOn: () => goOn(true),
    go,
  };
}
/** One press, sent once; what came back stands under it. */
export function useWalletAct() {
  const { fromWallet: it, pay } = usePlug(),
    [busy, wait] = useState<string | null>(null),
    /** `away`: these words say that it was put away. */ [bad, fail] = useState<{ words: string; away: boolean } | null>(null),
    [ended, end] = useState<{ id: string; state: string; what: WalletAct } | null>(null),
    once = useRef(false),
    /** They pressed to go on with one, and their wallet may still ask. Nothing else on that page stops when they leave it. */
    goesOn = useRef(false);
  useEffect(() => () => void (goesOn.current && pay?.leaveAsked?.()), [pay]);
  const run = (what: string, work: () => Promise<{ ok: true; words?: string } | Refused>, then?: (words?: string) => void): void => {
    if (once.current) return;
    once.current = true;
    goesOn.current = what === 'go on';
    wait(what);
    fail(null);
    void work()
      .catch((): Refused => ({ refused: 'next.no_answer', words: 'No response yet. Check again in a moment.' }))
      .then((o) => {
        once.current = goesOn.current = false;
        wait(null);
        if (o.words) fail({ words: o.words, away: what === 'drop' && !('refused' in o) });
        if (!('refused' in o)) then?.(o.words);
      });
  };
  return {
    busy,
    bad: bad?.words ?? null,
    /**
     * The same on the page of one order. It stands there also when the order has left the list (null), since a press can be what took it out. That it was put
     * away is no longer true of one that arrived after all.
     */
    told: (x: WalletOrder | null): string | null => (bad && !(bad.away && x && !x.may.includes('drop')) ? bad.words : null),
    /** The end of it went out, and the list doesn't say so yet. A second press would only cost a second fee. */
    went: (x: WalletOrder): boolean => ended?.id === x.id && ended.state === x.state && x.may.includes(ended.what),
    act: (x: WalletOrder, what: WalletAct) =>
      run(
        what,
        () => it!.act(x.id, what),
        // After going on, words say that nobody is certain yet. After an end they say what is left of it, and it is over all the same.
        (words) => (what === 'go on' && words ? undefined : end({ id: x.id, state: x.state, what })),
      ),
    allow: (to: 'needed' | 'nothing') => run(to, () => it!.allow(to)),
    raise: ({ id, raise }: WalletOrder) => (raise ? run('raise', () => it!.raise(id, raise.to)) : undefined),
    cut: (p: Permit, to: Dec) => run(`cut ${p.asset} ${p.for}`, () => it!.cut(p, to)),
    bringBack: (aside: readonly Put[]) => run('back', () => it!.bringBack(aside.flatMap((x) => x.ends ?? []))),
  };
}
export const useWalletOrder = (id: string): WalletOrder | null | undefined => {
  const all = useKnown(usePlug().fromWallet?.items);
  return all ? (all.find((x) => x.id === id) ?? all.find((x) => x.was === id) ?? null) : undefined;
};
/** Where nothing of it can be shown. That nobody could read it is said, and never taken for none. */
export function useNothingThere(): string {
  const it = usePlug().fromWallet,
    read = useKnown(it?.permits);
  return !it || read ? 'No open orders or permissions.' : 'Can’t be read right now.';
}
/** Everything the wallet has allowed or put aside. Null: it isn't here, or nothing of it is theirs. */
export function useWalletPlace() {
  const plug = usePlug(),
    it = plug.fromWallet,
    here = useKnown(it?.here),
    now = useKnown(it?.now),
    items = useKnown(it?.items) ?? [],
    permits = useKnown(it?.permits),
    aside = useKnown(it?.aside) ?? [];
  if (!it || !here || (!items.length && !permits?.length && !aside.length && !now?.notes?.length)) return null;
  return {
    now: now ?? null,
    /** What lies in it, with its network. */ has: holds(now),
    items,
    /** Undefined: they weren't read. */ permits,
    aside,
  };
}
