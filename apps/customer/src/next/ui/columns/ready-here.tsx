/**
 * Orders of theirs in this coin that wait for the market, on the coin's own page. The message on their phone leads here, so what has happened is said first,
 * with the way to its review. Nothing is sent before that.
 */
import { useState, type JSX } from 'react';
import { isReady, orderMarket, upFirst } from '../../base/wait-lines.ts';
import type { Draft, MarketId } from '../../plug.ts';
import type { Wait } from '../../plug/waits.ts';
import { Sign, day, plain, useKnown, usePlug, useSomeRead } from './kit.tsx';
import { timeWords } from './locale.ts';
import './ready-here.css';

/** It can lie ready for days. */
const since = (at: number): string =>
  `${new Date(at).toDateString() === new Date().toDateString() ? 'at' : `on ${day(at)},`} ${timeWords(at, { hour: '2-digit', minute: '2-digit' })}`;
export function ReadyHere({ markets, review }: { markets: readonly MarketId[]; review(draft: Draft): void }): JSX.Element {
  const here = useSomeRead(usePlug().waits).filter((w) => w.state !== 'over' && w.draft && markets.includes(orderMarket(w)));
  return (
    <>
      {[...here.filter(isReady), ...here.filter((w) => !isReady(w))].map((w) => (
        <One key={w.id} w={w} review={review} />
      ))}
    </>
  );
}
function One({ w, review }: { w: Wait; review(draft: Draft): void }): JSX.Element {
  const plug = usePlug(),
    [busy, setBusy] = useState(false),
    [no, setNo] = useState(''),
    { happened } = w;
  const drop = (): void => {
    setBusy(true);
    void plug.waits!.drop(w.id).then((r) => {
      setBusy(false);
      setNo('refused' in r ? r.words : '');
    });
  };
  return (
    <div className="risk" role="status" data-wait={w.state}>
      <Sign of="bell" />
      <p>
        <span>{happened ? `${happened.words} ${since(happened.at)}.` : `Waits until ${w.words}, then asks you.`} </span>
        <span>{upFirst(w.act)}.</span>
        {no || w.why ? <span> {plain(no || w.why!)}</span> : null}
      </p>
      <nav>
        {isReady(w) ? (
          <button type="button" onClick={() => review(w.draft!)}>
            Review
          </button>
        ) : null}
        <button type="button" className="quiet" disabled={busy} onClick={drop}>
          {isReady(w) ? 'Let it pass' : 'Take away'}
        </button>
      </nav>
    </div>
  );
}
