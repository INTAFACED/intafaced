import { useEffect, useState } from 'react';
import type { Market, MarketId } from '../../plug';
import { useAge } from '../../base/prices.ts';
import { base, cash, Pair, price as priced, units, useMarket, usePlug, useQuote, useShell, val } from './core';
import { Window } from './card';
import { useDrafts, type Typed } from './drafts';
import { closeWords } from './close-words';

/** A second press of a double click, or a key that is still held, is no answer to a question nobody has read. */
const READ_MS = 400;

const sideWords = (m: Market | undefined, side: 'long' | 'short') =>
  m?.kind === 'spot' ? (side === 'long' ? 'Buy' : 'Sell') : side === 'long' ? 'Buy / Long' : 'Sell / Short';
function sizeWords(t: Typed, coin: string): string | null {
  if (!t.size) return null;
  if (t.reduce) return closeWords(t.size, t.closeIn, coin);
  if (!/^\d+(\.\d+)?$/.test(t.size)) return t.size;
  switch (t.unit) {
    case 'base':
      return `${units(t.size)} ${coin}`;
    case 'percent':
    case 'free':
      return `${t.size}% of free money`;
    case 'risk':
    case 'loss':
      return `${cash(t.size)} at risk`;
    default:
      return cash(t.size);
  }
}
/** What was typed for a market, in the order the ticket has it. `taking`: a price that takes the place of its own prices is on its way, with a side or without. */
export function draftWords(t: Typed, m: Market | undefined, coin: string, taking?: { side?: 'long' | 'short' | undefined }): string {
  const side = taking?.side ?? t.side,
    at = (v: string) => priced(v, m);
  return [
    t.reduce ? null : sideWords(m, side),
    sizeWords(t, coin),
    ...(taking
      ? []
      : [
          t.when ? `stop entry ${at(t.when)}` : null,
          t.laddered ? `${t.count} orders` : t.kind === 'limit' && t.limit ? `limit ${at(t.limit)}` : null,
        ]),
    // A price that was typed for the other side goes with it.
    !t.reduce && t.protect !== false && t.stop && side === t.side ? `stop ${at(t.stop)}` : null,
    !t.reduce && t.targetEnabled && t.target && side === t.side ? `take profit ${at(t.target)}` : null,
    t.lasts === 'maker only' ? 'post only' : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

/**
 * A price was pressed in a panel of another market than the ticket's. A price means nothing without its market, so the ticket would have to go
 * along: that is asked, with both markets named. Nothing has changed until somebody says yes.
 */
export function PriceFrom({
  price,
  market,
  side,
  breaks,
  from,
  take,
  keep,
}: {
  price: string;
  market: MarketId;
  side?: 'long' | 'short' | undefined;
  breaks?: boolean | undefined;
  from: MarketId;
  take: () => void;
  keep: () => void;
}) {
  const { market: now } = useShell(),
    m = useMarket(market),
    q = val(useQuote(market)),
    age = useAge(usePlug().quote(market)),
    drafts = useDrafts(),
    coin = base(market),
    old = base(from),
    multiple = (drafts?.seats(from).length ?? 0) > 1,
    there = drafts?.behind(market, from) ?? [],
    here = drafts?.behind(from, from) ?? [],
    ofHere = useMarket(from),
    [read, reads] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => reads(true), READ_MS);
    return () => clearTimeout(t);
  }, []);
  // The desk went on to another market by itself, such as by the address: then this question is about nothing any more.
  useEffect(() => {
    if (now !== from) keep();
  }, [now, from, keep]);
  return (
    <Window title={`Order is on ${old}`} kind="drawer" beside={read} close={keep}>
      <p className="statement">
        You pressed {coin} at {priced(price, m)}.
      </p>
      <Pair name={`${coin} order`}>
        {side ? sideWords(m, side) + ' · ' : ''}
        {breaks ? 'Stop entry' : 'Limit'} {priced(price, m)}
      </Pair>
      {q && <Pair name={age?.at ? `${coin} at ${age.at}` : `${coin} now`}>{priced(q.mark, m)}</Pair>}
      {multiple && <p>If more than one {coin} ticket opens, choose one to edit. Neither price nor side will change.</p>}
      {there.map(({ typed }, i) =>
        multiple ? (
          <p key={i}>
            Unsent {coin} order · {draftWords(typed, m, coin)}
          </p>
        ) : (
          <p key={i}>
            Your unsent {coin} order comes back with this price: {draftWords(typed, m, coin, { side })}.
          </p>
        ),
      )}
      {here.map(({ typed }, i) => (
        <p key={i}>
          Your unsent {old} order is kept for when you return: {draftWords(typed, ofHere, old)}.
        </p>
      ))}
      <p>Panels that follow the order change to {coin} too.</p>
      <button
        type="button"
        className="primary"
        onKeyDown={(e) => {
          if (e.repeat) e.preventDefault();
        }}
        onClick={() => {
          if (read) take();
        }}
      >
        Change order to {coin}
      </button>
      <button type="button" data-start onClick={keep}>
        Keep {old} <kbd>Esc</kbd>
      </button>
    </Window>
  );
}
