/** Orders that wait for the market: its row in the open orders, and the line when it has happened. */
import { still } from '../../../base/still';
import { useEffect, useMemo, useRef } from 'react';
import type { Live } from '../../../plug';
import type { Wait, When } from '../../../plug/waits';
import { countdown } from '../../../base/format';
import {
  base,
  makes,
  clock,
  day,
  Icon,
  price,
  tone,
  Tool,
  units,
  useDeskEvents,
  useFeed,
  useMarket,
  useNow,
  usePlug,
  useShell,
  val,
} from '../core';
import { composing, ENTER } from '../../../base/keys.ts';
import './waits.css';

const none: Live<readonly Wait[]> = still({ is: 'known', value: [], at: 0 });
const LENGTH = { '5m': '5 min', '15m': '15 min', '1h': 'Hour', '4h': '4 h', '1d': 'Day' } as const;
/** "RSI 14 goes below 30", and its candle beside it in the column of prices. */
const goesOf = ({ says }: Extract<When, { is: 'watch' }>) => says.replace(/ on (?:the )?\d+[mhd]\b.*$/, '');
const candleOf = ({ watch: { frame, on } }: Extract<When, { is: 'watch' }>) =>
  frame === null ? '–' : on === 'close' ? `${frame} close` : frame;
/** "Hour closes below", "Falls to": what it waits for, in the words of a table. */
export const waitsOn = (w: When) =>
  w.is === 'watch'
    ? big(goesOf(w))
    : w.is === 'touch'
      ? w.way === 'up'
        ? 'Rises to'
        : 'Falls to'
      : `${LENGTH[w.step]} closes ${w.way === 'up' ? 'above' : 'below'}`;
const big = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);

/** Those that still wait or are ready, the ready ones first. */
export function useWaits() {
  const all = val(useFeed(usePlug().waits ?? none));
  return useMemo(
    () => (all ?? []).filter((w) => w.state !== 'over').sort((a, b) => +(b.state === 'ready') - +(a.state === 'ready') || b.at - a.at),
    [all],
  );
}

export function Closes({ at, wide }: { at: number; wide?: boolean }) {
  const now = useNow();
  return (
    <>
      {wide ? 'This candle closes in ' : ''}
      {countdown(at, now)}
    </>
  );
}
/** In the table of the open orders, in its own columns. */
export function WaitRow({ wait: w }: { wait: Wait }) {
  const p = usePlug(),
    { market, go, popup, review, tell } = useShell(),
    m = useMarket(w.market),
    ready = w.state === 'ready',
    out = w.does?.effect === 'closes' || w.does?.effect === 'shrinks',
    // what a close does to a trade that isn't read has no answer yet
    unread = w.draft?.do === 'close' && !w.does?.effect;
  const drop = () =>
    void p.waits?.drop(w.id).then((r) => {
      if (r.words) tell(r.words, !('refused' in r));
    });
  return (
    <tr className={'waitRow' + (market === w.market ? ' selected' : '')} data-state={w.state} title={`When ${w.words}, ${w.act}`}>
      <td>
        <button onClick={() => go('desk', w.market)}>
          <b>{base(w.market)}</b>
        </button>
      </td>
      <td className="waitAct">
        {w.draft ? big(w.act) : 'Tell me'}
        {w.does?.earns && <span className={tone(w.does.earns.amount)}> {makes(w.does.earns.amount)}</span>}
      </td>
      <td>
        {ready ? <b className="warn">Ready</b> : waitsOn(w.when)}
        {!ready && w.closes ? (
          <small>
            {' '}
            <Closes at={w.closes} />
          </small>
        ) : null}
      </td>
      <td>
        {ready ? (
          price(w.happened!.price, m)
        ) : w.when.is === 'watch' ? (
          candleOf(w.when)
        ) : (
          <button title="Change its price" onClick={() => popup('search', 'waiting ' + base(w.market))}>
            {price(w.when.price, m)} <Icon name="edit" size={11} />
          </button>
        )}
      </td>
      <td>{w.does?.size ? units(w.does.size) : '–'}</td>
      <td>–</td>
      <td>{!w.draft || unread ? '–' : out ? 'Yes' : 'No'}</td>
      <td>{clock(w.at)}</td>
      <td>
        {ready && w.draft ? (
          <button className="waitGo" onClick={() => review(w.draft!)}>
            Review
          </button>
        ) : (
          <span className="waitMode">{w.mode === 'send' ? 'Sends itself' : w.draft ? 'Asks you' : ''}</span>
        )}
        <Tool name="close" label={ready ? 'Let it pass' : 'Take away'} click={drop} />
      </td>
    </tr>
  );
}

/** It has happened: one line that says so, with what was asked for ready behind Enter. */
export function useReady() {
  const all = useWaits(),
    first = all.find((w) => w.state === 'ready' && w.draft);
  return { first, more: all.filter((w) => w.state === 'ready' && w.draft).length - 1 };
}
export function Ready({ wait: w, more }: { wait: Wait; more: number }) {
  const p = usePlug(),
    { review, tell } = useShell(),
    { asking } = useDeskEvents(),
    ref = useRef<HTMLDivElement>(null);
  const drop = () =>
      void p.waits?.drop(w.id).then((r) => {
        if (r.words) tell(r.words, !('refused' in r));
      }),
    send = () => review(w.draft!);
  const now = useRef({ drop, send });
  now.current = { drop, send };
  useEffect(() => {
    if (asking) return;
    const key = (e: KeyboardEvent) => {
      if (
        (e.key !== 'Enter' && e.key !== 'Escape') ||
        e.defaultPrevented ||
        composing(e) ||
        e.repeat ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        e.shiftKey ||
        document.querySelector('.summit dialog[open], .summit .workArea[inert], .summit :popover-open')
      )
        return;
      // Enter belongs to whatever button or field somebody stands on.
      if (
        e.target instanceof Element &&
        e.target.closest('input,select,textarea,canvas,button,a,[role=button],[role=slider]') &&
        !ref.current?.contains(e.target)
      )
        return;
      if (e.key === 'Enter' && e.target instanceof Element && e.target.closest('button')) return;
      e.preventDefault();
      if (e.key === 'Enter') now.current.send();
      else now.current.drop();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [asking]);
  const h = w.happened!;
  return (
    <div className="after waitReady" role="status" aria-label={h.words} ref={ref}>
      <div className="afterWords">
        <span>
          <b>{h.words}</b> <small>{h.late ? `${day(h.at)} ${clock(h.at)}, while you were away` : clock(h.at)}</small>
        </span>
        {w.why && <span>{w.why}</span>}
        {w.does?.earns && (
          <span>
            Now it brings <b className={tone(w.does.earns.amount)}>{makes(w.does.earns.amount)}</b>
          </span>
        )}
        {more > 0 && <span className="muted">{more} more</span>}
      </div>
      <button className="waitGo" onClick={send}>
        {big(w.act)} <kbd>{ENTER}</kbd>
      </button>
      <button className="afterDone" aria-label="Let it pass" onClick={drop}>
        Let it pass <kbd>Esc</kbd>
      </button>
    </div>
  );
}
