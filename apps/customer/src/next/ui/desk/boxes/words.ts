// "btc 1m 15m 4h with book" in ⌘K builds that desk.
import { useMemo } from 'react';
import type { Place } from '../../../base/command';
import { label } from '../../../base/command/markets.ts';
import { type Host, marketsOf } from '../../../base/command/rows.ts';
import { usePlug, useShell, val } from '../core';
import { useBench } from './Boxes';
import { built, say } from './say';

export function useDeskWords(): (text: string) => Place | null {
  const { store } = useBench(),
    p = usePlug(),
    { market, go, popup } = useShell();
  const known = useMemo(() => {
    const quotes = val(p.quotes.read()),
      size = (id: string) => Number(quotes?.[id]?.volume24h ?? 0);
    const open = (val(p.markets.read()) ?? []).filter((m) => m.open && m.kind === 'perp').sort((a, b) => size(b.id) - size(a.id));
    // "Majors" are the coins everybody means first, then what is traded most.
    const first = ['BTC', 'ETH', 'SOL'].flatMap((b) => open.find((m) => m.base === b)?.id ?? []),
      coins = open.filter((m) => m.group === 'crypto').map((m) => m.id);
    return { markets: open.map((m) => ({ base: m.base, id: m.id })), top: [...first, ...coins.filter((id) => !first.includes(id))] };
  }, [p]);
  return (text) => {
    const said = say(text, known.markets, known.top, market);
    return (
      said && {
        id: 'said',
        title: said.title,
        kind: 'setting',
        now: () => said.note,
        go: () => {
          popup(null);
          const { area } = store.read();
          store.said(said.title, built(said, area.w, area.h, store.kinds));
          if (said.main && said.main !== market) go('desk', said.main);
        },
      }
    );
  };
}

const listed = (all: readonly string[]): string => all.join(', ').replace(/, ([^,]*)$/, ' and $1');
/** "Show me nvidia and gold": the charts beside the main one take them, and with too few of those the line says who is left out. */
export function useBeside(): NonNullable<Host['beside']> {
  const { store } = useBench(),
    p = usePlug(),
    { popup } = useShell();
  return (markets) => {
    const by = marketsOf(p).by,
      n = store.beside().length,
      names = markets.map((m) => label(m, by)),
      title = `${listed(names.slice(0, n || names.length))} beside the main chart`,
      left = names.slice(n);
    return {
      id: 'beside',
      title,
      kind: 'setting',
      now: () =>
        n && left.length
          ? `Only ${n === 1 ? '1 chart stands' : `${n} charts stand`} there, so ${listed(left)} ${left.length === 1 ? 'is' : 'are'} left out`
          : '',
      ...(n ? {} : { off: 'No chart stands beside the main one. Add one first.' }),
      go: () => {
        popup(null);
        store.showBeside(
          markets.map((m) => m.id),
          title,
        );
      },
    };
  };
}
