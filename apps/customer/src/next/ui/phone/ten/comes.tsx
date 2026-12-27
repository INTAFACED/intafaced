/**
 * Whoever comes from the film on a phone finds Bitcoin's page, as the film's last picture showed it. Then the same chart goes back to the recorded
 * trade, as the desk does on a big screen: only for the arrival itself, only once in this browser, and only while no finger has touched the page. If one
 * has, the page stays theirs, and the trade lies over the buttons as one line that waits for a press.
 */
import { useContext, useEffect, useRef, useState, type JSX } from 'react';
import { DeskSeat, type Seat } from '../../../base/desk-entry.ts';
import { stoodAt } from '../../../base/first-picture.ts';
import { mayTurn, seenRecorded } from '../../../base/recorded.ts';
import { coin, figure, whenOf } from '../../../base/recorded-words.ts';
import { stopNoun } from '../../../base/stop-words.ts';
import { usePart } from '../../../base/use-live.ts';
import { onceSeen } from '../../../base/windows.ts';
import type { Asset } from '../../../plug/markets.ts';
import { WAY } from '../../columns/chart.tsx';
import { HouseIs, useKnown, usePlug } from '../../columns/kit.tsx';
import { known } from '../../columns/trail.ts';
import { carry } from './carry.ts';
import { useTen } from './offer.tsx';
import { TenRoom } from './way.ts';

/** So long the page of now is theirs, counted from when its chart is drawn and somebody sees it. The desk takes as long. */
const STANDS_MS = 2_700,
  /** A press that was on its way to "Buy" isn't meant for what stands there now. */ HOLDS_MS = 450;
const PRESS = ['pointerdown', 'pointerup', 'click'] as const,
  HAND = ['pointerdown', 'keydown', 'wheel'] as const;
/** These arrivals are over: the page turned, or a finger came first. */
const over = new WeakSet<Seat>();

/** What a finger begins in the moment of the turn does nothing, also when it comes up later. */
function holdPresses(): void {
  const until = performance.now() + HOLDS_MS;
  let held = false;
  const hold = (e: Event): void => {
    if (!e.isTrusted) return;
    const early = performance.now() < until;
    if (e.type === 'pointerdown') held = early;
    if (early || held) {
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    for (const one of PRESS) window.removeEventListener(one, hold, true);
  };
  for (const one of PRESS) window.addEventListener(one, hold, true);
}

export function Comes({ a, hidden }: { a: Asset; hidden: boolean }): JSX.Element | null {
  const plug = usePlug(),
    house = useContext(HouseIs),
    seat = useContext(DeskSeat),
    visits = useKnown(plug.who)?.as === 'visitor' && seat !== null,
    { first, ten } = useTen(plug, visits),
    here = first && ten !== null && coin(ten.position) === a.symbol ? ten : null,
    drawn = known(usePart(plug.candles(a.main, WAY['1D'][0]), (c) => c.length > 1)) === true,
    [waits, wait] = useState(() => seat !== null && seat.arrives && !over.has(seat) && mayTurn(location) === 'first'),
    line = useRef<HTMLDivElement>(null),
    go = useRef<(byItself: boolean) => void>(() => {});
  go.current = (byItself) => {
    if (!here) return;
    seenRecorded();
    if (byItself) holdPresses();
    carry(line.current?.closest('.sh')?.querySelector<HTMLElement>('.c-chart') ?? undefined);
    house.leave?.({ room: 'desk', part: here.hour.id });
  };
  useEffect(() => {
    if (!waits) return;
    const mine = (e: Event): void => {
      if (!e.isTrusted || stoodAt() === null) return;
      if (seat) over.add(seat);
      wait(false);
    };
    for (const one of HAND) window.addEventListener(one, mine, { capture: true, passive: true });
    return () => {
      for (const one of HAND) window.removeEventListener(one, mine, true);
    };
  }, [waits, seat]);
  const ready = waits && drawn && here !== null;
  useEffect(() => {
    if (!ready) return;
    let timer: ReturnType<typeof setTimeout> | undefined,
      gone = false,
      off = (): void => {};
    const turn = (): void => {
      const page = line.current?.closest<HTMLElement>('.sh');
      // Another page lies over it, such as the door, or it was pushed up: then it waits as a line.
      if (!page || page.closest('[inert]') || (page.querySelector('.sh-body')?.scrollTop ?? 0) > 8) return wait(false);
      if (seat) over.add(seat);
      go.current(true);
    };
    /** Out of sight no time passes. */
    const arm = (): void => {
      clearTimeout(timer);
      if (document.visibilityState === 'visible') timer = setTimeout(turn, STANDS_MS);
    };
    void TenRoom.prefetch().then(
      () => {
        if (gone) return;
        off = onceSeen(arm);
        document.addEventListener('visibilitychange', arm);
      },
      () => wait(false),
    );
    return () => {
      gone = true;
      off();
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', arm);
    };
  }, [ready, seat]);
  if (!here) return null;
  return (
    <div ref={line} className="tn-line" hidden={waits || hidden}>
      <button type="button" className="float" onClick={() => go.current(false)}>
        <span>
          {/* Beside live prices nothing may say that somebody holds this right now. */}
          <b>
            A {figure(here.position.size)} {coin(here.position)} trade with no {stopNoun(here.position.side)}
          </b>
          <small>{whenOf(here.hour)} · Recorded prices</small>
        </span>
        <em>Take it over</em>
      </button>
    </div>
  );
}
