/** The invitation is about a known, untouched practice account. A previous visit or a partial read is never evidence of that. */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { usePart } from '../../base/use-live.ts';
import { isZero, mul, round } from '../../base/dec.ts';
import type { Plug } from '../../plug.ts';
import { useKnown, usePlug } from '../columns/kit.tsx';
import { useWould } from '../glass/would.ts';

export const riskDollars = (total?: string | null) => (total ? round(mul(total, '0.01', 'floor'), 2, 'floor') : null);
export function idea(plug: Plug) {
  const account = plug.account.read();
  const amount = account.is === 'known' ? riskDollars(account.value.everything) : null;
  return amount && !isZero(amount) ? 'long ETH risk $' + amount + ' stop 2%' : null;
}
export function useExample(plug: Plug) {
  usePart(plug.positions, (p) => p.map((x) => x.market).join());
  usePart(plug.account, (a) => riskDollars(a.everything));
  const live = plug.positions.read();
  const copy = useKnown(plug.copy?.now);
  if (copy?.at === 'read' || copy?.at === 'reading') return 'Find a market';
  return live.is !== 'known' ? 'Find a market' : live.value.length ? 'what if everything falls 10%' : (idea(plug) ?? 'Find a market');
}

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

export type Look = {
  plug: Plug;
  origin: 'sample';
  time: number;
};
export function useFirst() {
  const plug = usePlug(),
    who = useKnown(plug.who);
  const account = usePart(plug.account, (a) => a.everything !== undefined && a.inTrading !== null);
  const holdings = usePart(plug.holdings, (h) => h.every((x) => x.asset === 'USDC' && !x.onItsWay));
  const trades = usePart(plug.positions, (ps) => ps.length);
  const orders = usePart(plug.orders, (os) => os.length);
  const fills = usePart(plug.fills, (fs) => fs.length);
  const todo = useKnown(plug.daily?.todo);
  const gaps = useKnown(plug.money?.gaps);
  const saved = useMemo(() => plug.kept?.('first-look-dismissed', false), [plug]);
  const dismissed = useKnown(saved);
  const copy = plug.copy;
  const now = useKnown(copy?.now);
  const [page, set] = useState<'begin' | 'show' | 'edit' | 'no'>('begin');
  const [book, read] = useState<Look | null>(null);
  const asking = useWould((w) => w.key);
  const available = plug.mode === 'practice' && who?.as === 'person' && !who.next?.wallet && !!document.getElementById('beta-try');
  const newAccount =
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
  const ready =
    trades.is === 'known' &&
    holdings.is === 'known' &&
    orders.is === 'known' &&
    account.is === 'known' &&
    account.value &&
    !gaps?.some((g) => g.id === 'trading');
  const visible =
    available && (page === 'show' || page === 'edit' || (page === 'begin' && !dismissed && newAccount && (!copy || now?.at === 'none')));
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
  const copied =
    visible && now?.at === 'copied' && !!ready && current.is === 'known' && current.value && refreshed.is === 'known' && refreshed.value;
  const active = visible && page !== 'edit' && (now?.at === 'read' || now?.at === 'copied' || !!book);
  const leave = useCallback(() => {
    read(null);
    set('no');
    saved?.set(true);
  }, [saved]);
  const back = useCallback(() => {
    read(null);
    set('edit');
  }, []);
  useEffect(() => {
    read(null);
    set('begin');
  }, [who?.name, plug]);
  useEffect(() => {
    if (!visible) return;
    const close = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('.palette.open,.dock.typing,.stage,.sh')) return;
      if (book) back();
      else leave();
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [visible, book, leave, back]);
  return {
    visible: !!visible && !asking,
    previewing: !!visible && !!asking,
    active: !!active && !asking,
    copy,
    now,
    copied,
    ready,
    available,
    book: visible && !asking ? book : null,
    leave,
    back,
    read,
    open: () => set('show'),
  };
}
export type First = ReturnType<typeof useFirst>;

export const amount = (value: string): boolean => /^\d{1,14}(?:\.\d{1,12})?$/.test(value) && !isZero(value);
