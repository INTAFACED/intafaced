/**
 * The dock: one piece of glass under the thumb. The line that takes what you type or say, and the four rooms. When the page is pushed up it
 * draws together to one row and lets the page be seen; when the page comes down again it opens. While somebody types it grows upwards with
 * what the words mean, and the page behind it shows what they would do before anything is sent.
 */
import {
  createElement,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type JSX,
  type RefObject,
} from 'react';
import { freeMoments } from '../../base/free.ts';
import { composing } from '../../base/keys.ts';
import type { MarketId, Plug } from '../../plug.ts';
import { useOnLayout } from '../columns/kept.ts';
import { Sign } from '../columns/kit.tsx';
import { extra, later } from '../columns/later.tsx';
import { useExample, useFirstLine } from '../first/entry.ts';
import { NewDot } from '../you/new-mark.tsx';
import type { Again } from './compared.ts';
import { Answer, Ideas } from './dock-first.tsx';
import { createLine } from './dock-line.ts';
import { ROOMS, type Room } from './dock-rooms.ts';
import type { FindsProps } from './finds.tsx';
import type { Open } from './opens.ts';
import { useKeyboard } from './keyboard.ts';

const Finds = later<FindsProps>(() => import('./finds.tsx').then((m) => m.Finds));
/** The light along its edge. The dock's glass stands without it. */
const Lens = extra<{ covered: boolean }>(() => import('./lens.tsx').then((m) => m.Lens));
/** For whoever needs the search before the first letter. */
export const findsHere = Finds.prefetch;
/** Without an answer about the account Home stands all the same after this long, and the search comes along. */
const STANDS_MS = 3_000;
/** So often a search that didn't come is asked for again while somebody waits for it. */
const AGAIN_MS = 4_000;

/** Brings the search along by itself, in the first free moment after the page stands. */
function useAhead(plug: Plug): void {
  const read = plug.account.read().is !== 'loading' && plug.positions.read().is !== 'loading',
    [late, isLate] = useState(false),
    stands = read || late;
  useEffect(() => {
    if (!stands) {
      const t = setTimeout(() => isLate(true), STANDS_MS);
      return () => clearTimeout(t);
    }
    const over = new AbortController();
    void freeMoments(over.signal)().then(() => {
      if (!over.signal.aborted) Finds.near();
      over.abort();
    });
    return () => over.abort();
  }, [stands]);
}

export function Dock({
  plug,
  open,
  under,
  covered,
  here,
  room,
  again = null,
  visit,
  near,
  box,
}: {
  plug: Plug;
  open: Open;
  /** A sheet lies over it. */ under: boolean;
  covered: boolean;
  here: MarketId | null;
  room: Room;
  /** The comparison they come back to. */ again?: Again | null;
  visit(r: Room): void;
  near?(r: Room): void;
  box: RefObject<HTMLDivElement | null>;
}): JSX.Element {
  const field = useRef<HTMLInputElement>(null),
    veil = useRef<HTMLDivElement>(null),
    glass = useRef<HTMLDivElement>(null),
    [list, setList] = useState<HTMLDivElement | null>(null),
    [line] = useState(createLine),
    text = useSyncExternalStore(line.watch, line.text),
    opened = useSyncExternalStore(line.watch, line.opened),
    asks = useSyncExternalStore(line.watch, line.asks),
    [focus, setFocus] = useState(false);
  const { suggestion, placeholder } = useExample(plug);
  useFirstLine(plug, (text) => {
    line.say(text);
    wake();
  });
  const came = useRef(again);
  useOnLayout([again], () => {
    const was = came.current;
    came.current = again;
    if (was === again) return;
    // The field stays as it is: they read here, and the keyboard would cover it.
    if (again) {
      line.say(again.words);
      wake();
    } else if (was && line.text() === was.words) line.clear();
  });
  useAhead(plug);
  const leave = (): void => {
    line.clear();
    field.current?.blur();
  };
  // The keyboard pushes the line up instead of covering it.
  const keys = useKeyboard(),
    up = focus || (opened && !!text),
    way = Finds.useWay(up);
  // Whoever is back on the line gets the search without a press.
  useEffect(() => {
    if (!way.failed) return;
    const t = setInterval(Finds.near, AGAIN_MS);
    addEventListener('online', Finds.near);
    return () => {
      clearInterval(t);
      removeEventListener('online', Finds.near);
    };
  }, [way.failed]);
  // Somebody types in a field of the page itself. Pushed up by that keyboard, the dock would cover what stands under the field.
  const away = under || (keys.types && !up && !!document.activeElement?.matches('input,textarea'));
  // How high the glass grows is set on it directly: no part of the dock is drawn again for it.
  useLayoutEffect(() => {
    const high = (px: number): void => glass.current?.style.setProperty('--high', `${px}px`);
    if (!list) return high(0);
    const read = (): void => high(list.offsetHeight + 11);
    read();
    const o = new ResizeObserver(read);
    o.observe(list);
    return () => o.disconnect();
  }, [list]);
  const now = ROOMS.findIndex(([r]) => r === room),
    wake = (): void => {
      delete box.current?.dataset['small'];
    };
  return (
    <>
      <div
        ref={veil}
        className={`found-veil${up ? ' on' : ''}`}
        onPointerDown={(e) => e.preventDefault()}
        // On the whole press, not on its beginning: gone by the end of it, it would let the press through to what lies under it.
        onClick={leave}
      />
      <div
        ref={glass}
        className={`dock float${away ? ' under' : ''}${up ? ' typing' : ''}`}
        inert={away}
        style={
          {
            transform: keys.lift && !away ? `translate3d(0,${-keys.lift}px,0)` : undefined,
            '--see': `${keys.see || innerHeight}px`,
            '--at': now,
          } as CSSProperties
        }
      >
        <Lens covered={covered} />
        {up ? (
          <div className="found nodrag">
            <div className="found-in" ref={setList}>
              {!text && !asks ? (
                <Ideas
                  plug={plug}
                  say={(t) => {
                    line.say(t);
                    field.current?.focus();
                  }}
                  go={(p) => {
                    open(p, -1);
                    field.current?.blur();
                  }}
                />
              ) : way.is ? null : way.failed ? (
                <div role="alert">
                  <Answer title="The search didn’t load." go="Try again" press={way.again} foot="What you typed stays here. Trying again…">
                    {null}
                  </Answer>
                </div>
              ) : (
                <p className="words" role="status">
                  Reading…
                </p>
              )}
            </div>
          </div>
        ) : null}
        {way.is
          ? createElement(way.is, { plug, open, under, covered, here, room, again, visit, line, field, veil, list, up, suggestion })
          : null}
        <label className="say" data-goes="search" onPointerDown={Finds.near}>
          <Sign of="find" />
          <span className="type">
            <input
              ref={field}
              value={text}
              enterKeyHint="go"
              data-open=""
              placeholder={placeholder}
              aria-label="Search or say what to do"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              onFocus={() => {
                setFocus(true);
                if (line.opened()) return;
                // What was done a moment ago would stand here unmarked, and the next words would be typed behind it.
                line.say('');
              }}
              onBlur={() => setTimeout(() => setFocus(false), 60)}
              onChange={(e) => line.say(e.target.value)}
              role="combobox"
              aria-autocomplete="list"
              // Set anew by the search, for what it has found.
              aria-expanded={false}
              onKeyDown={(e) => {
                // The keyboard uses arrows and Enter to choose characters while composing.
                if (composing(e.nativeEvent)) return;
                line.press(e);
              }}
            />
          </span>
          {text ? (
            <button
              type="button"
              className="clear"
              aria-label="Clear"
              // The field keeps its keyboard, and a press without a finger clears as well.
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => {
                line.say('');
                field.current?.focus();
              }}
            >
              <Sign of="shut" />
            </button>
          ) : null}
        </label>
        <nav className="rooms" aria-label="Rooms">
          <i />
          {ROOMS.map(([r, w, d], i) => (
            <button
              key={r}
              type="button"
              aria-current={r === room ? 'page' : undefined}
              data-goes={r === room ? undefined : r}
              style={{ '--i': i } as CSSProperties}
              onPointerEnter={near ? () => near(r) : undefined}
              onPointerDown={near ? () => near(r) : undefined}
              onFocus={near ? () => near(r) : undefined}
              onClick={() => {
                if (r === room && box.current?.dataset['small'] !== undefined) wake();
                else {
                  wake();
                  visit(r);
                }
              }}
            >
              <svg viewBox="0 0 18 18" aria-hidden>
                <path d={d} />
              </svg>
              {r === 'home' && room !== 'home' ? <NewDot /> : null}
              <small>{w}</small>
            </button>
          ))}
        </nav>
      </div>
    </>
  );
}
