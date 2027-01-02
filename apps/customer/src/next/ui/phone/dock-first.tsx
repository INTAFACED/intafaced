/** What the dock shows before its search has understood anything: what one could say, and the frame of an answer. It comes with the first files. */
import { someRead } from '../../base/known.ts';
import { useMemo, type JSX, type ReactNode } from 'react';
import { asOffered, inTheirWords } from '../../base/command/heard.ts';
import { withSuggested } from '../../base/command/suggested.ts';
import { idea } from '../first/entry.ts';
import type { Plug } from '../../plug.ts';
import { leads, sells } from '../columns/can.ts';
import { Sign } from '../columns/kit.tsx';
import { baseOf, known, type Page } from '../columns/trail.ts';
import { PRESSES } from './home.tsx';

/** Before anything is typed: the four things done most, and what one could say, with the person's own coins and people in it. */
export function Ideas({ plug, say, go }: { plug: Plug; say(t: string): void; go(p: Page): void }): JSX.Element {
  const lines = useMemo(() => {
    const trade = [...someRead(plug.positions.read())].sort((a, b) => Number(b.value) - Number(a.value))[0],
      coin = [...someRead(plug.holdings.read())]
        .filter((h) => {
          const x = h.asset === 'USDC' ? null : known(plug.daily?.asset(h.asset).read());
          return !!x && sells(plug, x, [h]);
        })
        .sort((a, b) => Number(b.value ?? 0) - Number(a.value ?? 0))[0],
      who = known(plug.money?.people.read())?.find((x) => x.name)?.name,
      quote = known(plug.quotes.read())?.['BTC-PERP']?.mark,
      out: [string, string][] = [];
    if (trade) out.push(['can I walk away?', 'check your exits'], ['what if everything falls 10%', 'see where each trade ends']);
    else if (idea(plug)) out.push([idea(plug)!, 'size from what you could lose']);
    if (trade) out.push([`close half of ${baseOf(plug, trade.market).toLowerCase()}`, 'a part of your trade']);
    if (who) out.push([`send 20 to ${who.toLowerCase()}`, 'money to a person']);
    if (coin) out.push([`sell half of my ${(coin.name ?? coin.asset).toLowerCase()}`, 'a coin you own']);
    if (quote) out.push([`tell me when btc hits ${Math.round((Number(quote) * 1.04) / 500) * 500}`, 'an alert']);
    const ask = known(plug.rest?.asks.read())?.find((x) => /fees|liquidation/i.test(x));
    out.push(ask ? [ask.replace(/\?$/, '').toLowerCase(), 'a question about your money'] : ['nvidia', 'any coin, share or metal']);
    return withSuggested(plug, out);
  }, [plug]);
  return (
    <>
      <div className="quick">
        {PRESSES.filter(([, , p]) => leads(plug, p)).map(([w, s, p]) => (
          <button key={w} type="button" onPointerDown={(e) => e.preventDefault()} onClick={() => go(p)}>
            <Sign of={s} />
            {w}
          </button>
        ))}
      </div>
      {lines.map(([t, w]) => (
        <button key={t} type="button" className="fr idea" onPointerDown={(e) => e.preventDefault()} onClick={() => say(asOffered(t))}>
          <Sign of="go" />
          <span className="fn">
            <b>{inTheirWords(t)}</b>
            <small>{w}</small>
          </span>
        </button>
      ))}
    </>
  );
}
/** What the sentence means, in its own few figures. The one bright press leads to the review, never past it. */
export function Answer({
  face,
  title,
  go,
  press,
  foot,
  children,
}: {
  face?: ReactNode;
  title: string;
  go: string | null;
  press(): void;
  foot: string;
  children: ReactNode;
}): JSX.Element {
  return (
    <div className="ans">
      <div className="ans-top">
        {face}
        <b>{title}</b>
        {go ? (
          <button type="button" className="ans-go" onPointerDown={(e) => e.preventDefault()} onClick={press}>
            {go}
          </button>
        ) : null}
      </div>
      {children}
      {foot ? <p className="ans-foot">{foot}</p> : null}
    </div>
  );
}
