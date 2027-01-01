/** The invitation is about a known, untouched practice account. A previous visit or a partial read is never evidence of that. */
import { noBetter } from '../../base/cents.ts';
import { useSuggestion } from '../../base/command/use-suggestion.ts';
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { veil } from '../../base/veil.ts';
import { still } from '../../base/known.ts';
import { usePart } from '../../base/use-live.ts';
import { onFirstLook } from '../../base/first-look.ts';
import { leaveReading, showReading, useLeftReading } from '../../base/borrowed.ts';
import { cmp, isZero, mul, round } from '../../base/dec.ts';
import { hereOf } from '../../base/total.ts';
import type { Known, Live, Plug } from '../../plug.ts';
import { HouseIs, useKnown, usePlug } from '../columns/kit.tsx';
import { pageAt } from '../columns/trail.ts';
import { visitAt } from '../../places.ts';
import { useWould } from '../glass/would.ts';

export function riskDollars(total?: string | null) {
  if (!total || cmp(total, '0') <= 0) return null;
  const proposed = mul(total, '0.01', 'floor');
  return cmp(proposed, '1') < 0 ? noBetter(proposed) : round(proposed, 0, 'half-up');
}
const example = (amount: string) => `long ETH risk $${amount} stop 2%`;
export function idea(plug: Plug) {
  const account = plug.account.read();
  const amount = account.is === 'known' ? riskDollars(hereOf(account.value)) : null;
  return amount && !isZero(amount) ? example(amount) : null;
}
export function useExample(plug: Plug) {
  usePart(plug.positions, (p) => p.map((x) => x.market).join());
  usePart(plug.account, (a) => riskDollars(hereOf(a)));
  const live = plug.positions.read(),
    copy = useKnown(plug.copy?.now),
    hidden = useSyncExternalStore(veil.watch, veil.on),
    find = copy?.at === 'read' || copy?.at === 'reading' || live.is !== 'known',
    trade = !find && !live.value.length ? idea(plug) : null,
    suggestion = find ? 'Find a market' : live.value.length ? 'what if everything falls 10%' : (trade ?? 'Find a market');
  const question = useSuggestion(plug, true);
  if (question) return { suggestion: question, placeholder: question };
  // The ordinary example reveals 1% of the balance. Only the placeholder gets a fixed amount, never a selectable command.
  return { suggestion, placeholder: `Search, or say it: “${hidden && trade ? example('100') : suggestion}”` };
}

const NOT_YET: Live<boolean> = still({ is: 'loading' });

/** Open the ordinary line at either edge of the page. No command is run. */
const lines = new WeakMap<Plug, (text: string) => void>();
export function useFirstLine(plug: Plug, show: (text: string) => void) {
  useEffect(() => {
    lines.set(plug, show);
    return () => {
      lines.delete(plug);
    };
  }, [plug, show]);
}
export function showLine(plug: Plug, text: string) {
  lines.get(plug)?.(text);
}

export function useFirst() {
  const plug = usePlug(),
    house = useContext(HouseIs),
    who = useKnown(plug.who);
  // The list of markets says whether this is the practice exchange, so once it is there this looks again.
  usePart(plug.markets, (all) => all.length > 0);
  const account = usePart(plug.account, (a) => a.everything !== undefined && a.inTrading !== null);
  const holdings = usePart(plug.holdings, (h) => h.every((x) => x.asset === 'USDC' && !x.onItsWay));
  const trades = usePart(plug.positions, (ps) => ps.length);
  const orders = usePart(plug.orders, (os) => os.length);
  const fills = usePart(plug.fills, (fs) => fs.length);
  const todo = useKnown(plug.daily?.todo);
  const gaps = useKnown(plug.money?.gaps);
  // A boolean dismisses the invitation. Closing a copy dismisses only that particular reading.
  const saved = useMemo(() => plug.kept?.<boolean | number>('first-look-dismissed', false), [plug]);
  const dismissed = useKnown(saved);
  const copy = plug.copy;
  // A page that is opened again begins as the one they left: that a copy stands is known at once, and its newest answer comes after it.
  const now = useKnown(copy?.seen ?? copy?.now);
  const waits = useKnown(copy?.now) === null;
  const [page, set] = useState<'begin' | 'show' | 'edit' | 'no'>('begin');
  const asking = useWould((w) => w.key);
  /** Without an account they read one all the same. What they read comes along through the door, and stays until it is their own copy. */
  const visitor = who?.as === 'visitor',
    carried = now?.at === 'read' && !!now.visiting;
  /** Only the practice exchange has copies, so one that stands says that this is it, before the exchange has said so itself. */
  const stood = now?.at === 'copied';
  const available =
    (plug.mode === 'practice' || stood) && !!copy && (visitor || carried || (who ? who.as === 'person' && !who.next?.wallet : stood));
  const surelyNew =
    account.is === 'known' &&
    account.value &&
    holdings.is === 'known' &&
    holdings.value &&
    trades.is === 'known' &&
    !trades.value &&
    orders.is === 'known' &&
    !orders.value &&
    fills.is === 'known' &&
    !fills.value &&
    (!plug.money || (plug.money.gaps.read().is === 'known' && gaps?.length === 0)) &&
    plug.daily?.todo.read().is === 'known' &&
    todo?.some((t) => t.id === 'trade' && t.state === 'open');
  // Once it is sure, a read that is late takes nothing away from under their hand. Only an answer that says otherwise does.
  const sure = useRef<{ plug: Plug; name: string | null } | null>(null);
  const against = <T>(read: Known<T>, good: (value: T) => boolean) => 'value' in read && !good(read.value);
  const newAccount =
    surelyNew ||
    (sure.current?.plug === plug &&
      sure.current.name === (who?.name ?? null) &&
      !against(account, (is) => is) &&
      !against(holdings, (none) => none) &&
      ![trades, orders, fills].some((read) => against(read, (n) => !n)) &&
      !todo?.some((t) => t.id === 'trade' && t.state !== 'open'));
  useLayoutEffect(() => {
    sure.current = newAccount ? { plug, name: who?.name ?? null } : null;
  }, [newAccount, plug, who?.name]);
  const ready =
    trades.is === 'known' &&
    holdings.is === 'known' &&
    orders.is === 'known' &&
    account.is === 'known' &&
    account.value &&
    (!plug.money || (plug.money.gaps.read().is === 'known' && gaps !== null && !gaps.some((g) => g.id === 'trading')));
  // On the first day a reload or trip to the desk brings the story back. Never close it under somebody's hand.
  const [arrived] = useState(Date.now);
  const returning = now?.at === 'copied' && now.made.copied !== dismissed && arrived - now.made.copied < 24 * 3_600_000;
  const visible =
    available &&
    (visitor ||
      page === 'show' ||
      page === 'edit' ||
      (page === 'begin' && (carried || returning || (!dismissed && newAccount && (!copy || now?.at === 'none')))));
  // A fresh read may reach us before the practice exchange has reloaded. The former book cannot stand in for the copy.
  const stamp = now?.at === 'copied' ? now.made.copied : 0;
  const current = usePart(plug.positions, () => {
    const state = plug.positions.read();
    return !!stamp && state.is === 'known' && state.at >= stamp;
  });
  const refreshed = usePart(plug.account, () => {
    const state = plug.account.read();
    return !!stamp && state.is === 'known' && state.at >= stamp;
  });
  const held = usePart(copy?.stands ?? NOT_YET, (yes) => yes);
  const resting = usePart(plug.orders, () => {
    const state = plug.orders.read();
    return !!stamp && state.is === 'known' && state.at >= stamp;
  });
  const copied =
    held.is === 'known' &&
    held.value &&
    resting.is === 'known' &&
    resting.value &&
    visible &&
    now?.at === 'copied' &&
    !!ready &&
    current.is === 'known' &&
    current.value &&
    refreshed.is === 'known' &&
    refreshed.value;
  const looks = now?.at === 'read' ? (now.looks ?? null) : null,
    looked = useRef(false);
  // It ended here or on the desk: Home is their own again, as it was before.
  useLayoutEffect(() => {
    if (looked.current && !looks) set('begin');
    looked.current = !!looks;
  }, [looks]);
  // Closed on the desk is closed here too.
  const closed = useLeftReading(copy, now);
  useLayoutEffect(() => {
    if (closed && !visitor) set('no');
  }, [closed, visitor]);
  // Closing the question about what they pasted before they signed in is a no to it: what they had here stands there again.
  const declined = closed && !visitor && now?.at === 'read' && !!now.visiting && !!now.asks;
  useEffect(() => {
    if (declined) void copy?.clear();
  }, [declined, copy]);
  const active = visible && !closed && page !== 'edit' && (now?.at === 'read' || now?.at === 'copied');
  const looksAt = active && now?.at === 'read' ? now.found : null;
  useEffect(() => {
    if (copy && looksAt) showReading(copy, looksAt);
  }, [copy, looksAt]);
  const leave = useCallback(() => {
    // Nobody keeps what a visitor read. Closing it ends it, and the way to the next one stands there again.
    if (visitor) return void copy?.clear();
    if (looks) {
      void copy?.clear();
      const to = visitAt(new URL(looks.back, location.origin)),
        page = pageAt(to);
      if (page) house.open('home', 0, '', page);
      else if (to.room === 'markets' || to.room === 'money' || to.room === 'activity') house.open('home', 0, '', { k: to.room });
      else if (to.room !== 'home') house.leave?.(to);
      return;
    }
    if (copy && now?.at === 'read') leaveReading(copy, now.found);
    set('no');
    saved?.set(now?.at === 'copied' ? now.made.copied : true);
  }, [saved, visitor, copy, now, looks, house]);
  const back = useCallback(() => {
    set('edit');
  }, []);
  // Another person begins anew. Somebody who comes through the door with what they read goes on with it, also once their name is known.
  const as = who?.as,
    name = who?.name ?? null,
    before = useRef({ as, name, plug });
  useEffect(() => {
    const was = before.current;
    before.current = { as, name: name ?? (as === 'person' ? was.name : null), plug };
    if (carried) set('show');
    else if (plug !== was.plug || (was.as === 'person' && as === 'visitor') || (was.name && name && was.name !== name)) set('begin');
  }, [as, name, plug, carried]);
  useEffect(() => {
    if (available && copy && !visitor) return onFirstLook(copy, back);
  }, [available, copy, visitor, back]);
  return {
    visible: !!visible && !asking,
    previewing: !!visible && !!asking,
    active: !!active && !asking,
    copy,
    now,
    /** What `now` says is from the last visit. */ waits,
    copied,
    ready,
    visitor,
    leave,
    back,
    open: () => {
      if (copy && now?.at === 'read') showReading(copy, now.found);
      set('show');
    },
  };
}
export type First = ReturnType<typeof useFirst>;

export const amount = (value: string): boolean => /^\d{1,14}(?:\.\d{1,12})?$/.test(value) && !isZero(value);
