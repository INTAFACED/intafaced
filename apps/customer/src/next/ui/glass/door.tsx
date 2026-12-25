/**
 * The way to the desk, alone at the bottom left. It is the one thing here that isn't glass: a small piece of the desk itself, in the desk's own
 * black. Under the hand it says what waits there. What it looks like is one component, `DoorFace`; what a press does is shell.ts.
 */
import { useRef, useState, type JSX, type PointerEvent } from 'react';
import { useLive } from '../../base/use-live.ts';
import type { Dec, MarketId, Plug } from '../../plug.ts';
import { Price, Moved, cash, tone } from '../columns/kit.tsx';
import { useWhy } from '../columns/state.tsx';
import { known } from '../columns/trail.ts';
import { DoorFace } from './door-face.tsx';

/** Match the desk's default opening market without importing desk code. */
function deskMarketOf(plug: Plug): MarketId {
  const quotes = known(plug.quotes.read()),
    markets = known(plug.markets.read());
  const sorted = markets
    ?.filter((m) => m.open && m.kind === 'perp' && m.group === 'crypto' && quotes?.[m.id]?.volume24h)
    .sort((a, b) => Number(quotes?.[b.id]?.volume24h) - Number(quotes?.[a.id]?.volume24h));
  return sorted?.[0]?.id ?? 'BTC-PERP';
}

export function Door({
  plug,
  go,
  near,
}: {
  plug: Plug;
  go(): void;
  /** The hand is on its way: the desk may get ready. */ near(): void;
}): JSX.Element {
  const [on, set] = useState(false),
    warm = useRef<(() => void) | null>(null),
    took = useRef(false);
  const come = (): void => {
    set(true);
    near();
  };
  // Only on an actual press (never abandoned hover or focus): start the live book subscription ~50ms early so it arrives before click commits.
  // Keep it alive briefly past Door hide so Desk's BookBox takes over the shared entry without a 1->0->1 subscriber drop.
  const press = (e: PointerEvent<HTMLButtonElement>): void => {
    if (e.button !== 0) return;
    near();
    warm.current?.();
    const stop = plug.book(deskMarketOf(plug), undefined, true).watch(() => undefined);
    let done = false;
    let timer = 0;
    const finish = (): void => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onUp, true);
      stop();
      if (warm.current === finish) warm.current = null;
    };
    const onUp = (): void => {
      if (done) return;
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onUp, true);
      window.clearTimeout(timer);
      timer = window.setTimeout(finish, 400);
    };
    timer = window.setTimeout(finish, 1500);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onUp, true);
    warm.current = finish;
  };
  return (
    <>
      <button
        type="button"
        className="door"
        aria-label="Open the desk"
        onPointerDown={press}
        onMouseDown={(e) => {
          took.current = false;
          if (
            e.button ||
            (e.nativeEvent as MouseEvent & { sourceCapabilities?: { firesTouchEvents?: boolean } }).sourceCapabilities?.firesTouchEvents
          )
            return;
          e.preventDefault();
          took.current = true;
          go();
        }}
        onClick={(e) => {
          if (e.detail === 0 || !took.current) go();
          took.current = false;
        }}
        onPointerEnter={come}
        onPointerLeave={() => {
          took.current = false;
          set(false);
        }}
        onPointerCancel={() => {
          took.current = false;
        }}
        onFocus={come}
        onBlur={() => {
          took.current = false;
          set(false);
        }}
      >
        <DoorFace on={on} />
      </button>
      {on ? <Say plug={plug} /> : null}
    </>
  );
}
/** What waits there. */
function Say({ plug }: { plug: Plug }): JSX.Element {
  const read = useLive(plug.positions),
    all = known(read),
    why = useWhy('Your open trades', plug.positions),
    a = known(useLive(plug.account)),
    made: Dec | null = a?.openProfit ?? null;
  return (
    <div className="door-say" role="status">
      <b>Your trading desk</b>
      <span>
        BTC <Price id="BTC-PERP" /> <Moved id="BTC-PERP" />
      </span>
      {all?.length ? (
        <span>
          {all.length} open {all.length === 1 ? 'trade' : 'trades'} {made ? <i className={tone(made)}>{cash(made, true)}</i> : null}
        </span>
      ) : (
        // Only an answer of now that is empty says that there are none.
        <span>{read.is === 'known' ? 'No open trades' : (why ?? 'Your open trades can’t be read right now.')}</span>
      )}
    </div>
  );
}
