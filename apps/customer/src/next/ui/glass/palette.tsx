/**
 * The one line. It lies at the top of every room: type a coin, a person or what should happen. The field is here with the page. What it finds, answers and
 * draws under it (`found.tsx`) comes a moment after the page stands, and until then every letter is kept.
 */
import {
  startTransition,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type JSX,
  type MouseEvent,
} from 'react';
import type { Visit } from '../../base/house.ts';
import { DeskEntry } from '../../base/desk-entry.ts';
import { useVoice } from '../../base/command/use-voice.ts';
import { freeMoments, thinLine } from '../../base/free.ts';
import { composing, keys } from '../../base/keys.ts';
import { NOTHING } from '../../base/nowhere.ts';
import { FIRST as RECORDED } from '../../base/recorded.ts';
import { useLive } from '../../base/use-live.ts';
import type { MarketId, Plug } from '../../plug.ts';
import { Sign } from '../columns/kit.tsx';
import { useOnLayout } from '../columns/kept.ts';
import { later, type Way } from '../columns/later.tsx';
import { coinOf, known, nowherePage, pageAt, type Page } from '../columns/trail.ts';
import { useSaid } from '../said.ts';
import { useExample, useFirstLine } from '../first/entry.ts';
import { followLook } from '../../base/follow-of.ts';
import { labLeads } from '../../base/lab-of.ts';
import { toOwnTrades } from '../replay/own-trades.ts';
import type { FoundProps, Hands, Shown } from './found.tsx';
import { HeldLine } from './held-line.ts';
import { Pane, useLens } from './pool.tsx';
import { turn } from './tuner-state.ts';
import type { Again } from './way-back.ts';
import './palette.css';
// The look of an answer comes with the page, in the place among the other sheets that it always had.
import '../safe/picture.css';
// Small parts that the desk, the phone and Home share. They stay in the one file of all three: alone they would be a file more for each of them.
import '../../base/again.ts';
import '../../base/aside.ts';
import '../../base/warm-review.ts';

export type Room = 'home' | 'markets' | 'money' | 'activity' | 'account' | 'replay' | 'lab' | 'follow' | 'more';
interface Props {
  plug: Plug;
  go(p: Page): void;
  room(r: Room | 'desk' | 'door', part?: string, deskSearch?: Visit['deskSearch']): void;
  here(): MarketId | null;
}

/** What the line finds, answers and draws. */
export const Found = later<FoundProps>(() => import('./found.tsx').then((m) => m.Found));

export function useCommand({ plug, go, room, here }: Props): { c: HeldLine } {
  const now = useRef({ go, room, here });
  now.current = { go, room, here };
  const out = useMemo(
    () => ({
      c: new HeldLine({
        plug,
        here: () => now.current.here(),
        go: (p) => now.current.go(p),
        onColours: () => turn(true),
        own: () => toOwnTrades(plug, () => now.current.room('home'), false),
        visit: (v, to, looking) => {
          if (v.room === 'deal' || (v.room === 'activity' && v.part?.startsWith('closed:'))) to(pageAt(v) ?? { k: 'activity' });
          else if (v.room === 'lab') {
            if (looking) return;
            labLeads(v);
            now.current.room('lab');
          } else if (v.market) to(coinOf(plug, v.market));
          else if (looking) return;
          else if (v.room === 'desk') now.current.room('desk', v.part === RECORDED ? v.part : undefined, v.deskSearch);
          else if (v.room === 'follow') {
            // Only the room itself knows how to open one copy, and it may stand there already.
            followLook.set(v.part);
            now.current.room('follow', v.part);
          } else if (v.room === 'replay' || v.room === 'more') now.current.room(v.room, v.part);
          else if (v.room === 'money' || v.room === 'activity' || v.room === 'markets' || v.room === 'home') now.current.room(v.room);
          else if (v.room === 'account' || v.room === 'help') to(pageAt(v) ?? { k: 'account' });
          else if (v.room === 'door') now.current.room('door', v.part);
          else to(nowherePage(NOTHING));
        },
      }),
    }),
    [plug],
  );
  useEffect(() => () => out.c.close(), [out]);
  return out;
}

export function Palette({
  plug,
  go,
  cmd,
  home,
  again = null,
  reviewing,
}: {
  plug: Plug;
  go(p: Page): void;
  cmd: ReturnType<typeof useCommand>;
  home: boolean;
  /** What it opens with again, where somebody comes back from what they chose in it. */ again?: Again | null;
  reviewing: boolean;
}): JSX.Element {
  const field = useRef<HTMLInputElement>(null),
    veil = useRef<HTMLDivElement>(null),
    line = useRef<HTMLDivElement>(null),
    tab = useRef<HTMLElement>(null),
    keep = useRef<HTMLSpanElement>(null),
    s = useSyncExternalStore(cmd.c.watch, cmd.c.read, cmd.c.read),
    [own, pick] = useState<{ text: string; i: number } | null>(null);
  /**
   * Built behind the desk, Search is drawn once Home stands and nobody needs the page. In the press that leads Home it would be one more thing to wait for,
   * and right after it the next press would wait. Whoever opens it has it at once.
   */
  const [draws, draw] = useState(() => !document.querySelector('.summit'));
  if (s.open && !draws) draw(true);
  const found = Found.useWay(s.open),
    /** The keys that need something to choose from. */ hands = useRef<Hands | null>(null);
  // Home's header mounts before the wide dock. Ask for Search first so its files don't queue behind the chart and trade sheet.
  // Elsewhere, or on a thin line, leave the first requests to the page itself.
  useEffect(() => {
    if (home && draws && !thinLine()) return Found.near();
    const over = new AbortController();
    void freeMoments(over.signal)().then(() => {
      if (over.signal.aborted) return;
      over.abort();
      Found.near();
      startTransition(() => draw(true));
    });
    return () => over.abort();
  }, [home, draws]);
  const { suggestion, placeholder } = useExample(plug);
  const markets = known(useLive(plug.markets)) ?? [];
  const voice = useVoice({
    open: s.open,
    markets,
    onHear: (text, alts) => {
      if (!cmd.c.read().open) cmd.c.open();
      cmd.c.say(text, alts);
    },
  });
  const clearVoiceNotice = voice.clearNotice;
  useEffect(() => {
    if (s.refused) clearVoiceNotice();
  }, [s.refused, clearVoiceNotice]);
  // While speaking, scroll the line to the end (and keep it pinned as the palette animates width) so the stop just spoken stays in view.
  const spokenNow = cmd.c.isSpoken() || voice.state.status === 'listening';
  useLayoutEffect(() => {
    const el = field.current;
    if (!el || !s.open || !spokenNow || !s.text) return;
    const pinEnd = (): void => {
      const end = el.value.length;
      if (document.activeElement === el) el.setSelectionRange(end, end);
      el.scrollLeft = el.scrollWidth;
    };
    pinEnd();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(pinEnd);
    ro.observe(el);
    return () => ro.disconnect();
  }, [s.text, s.open, spokenNow]);
  useFirstLine(plug, (text) => {
    if (!cmd.c.read().open) cmd.c.open();
    cmd.c.type(text);
    field.current?.focus();
  });
  // Whoever asked for the line before the page stood has it now, with every letter since and the place they write at.
  const entry = useContext(DeskEntry);
  useLayoutEffect(() => {
    const el = field.current;
    if (!entry?.searching() || !el) return entry?.cancel();
    const at = entry.selection(),
      words = entry.words();
    el.focus();
    if (!words) return;
    cmd.c.type(words);
    // In the field at once: the next letter may come before React has drawn these.
    el.value = words;
    el.setSelectionRange(...at);
  }, [entry, cmd]);
  // What was found says this to the field and the veil itself, in the same picture. Through React each letter would be drawn twice. Nothing else writes these.
  const show = useCallback(({ lists, on, clear, keeps }: Shown): void => {
    const el = field.current;
    for (const [name, value] of [
      ['aria-expanded', String(!!lists)],
      ['aria-controls', lists],
      ['aria-activedescendant', on],
    ] as const)
      if (value === null) el?.removeAttribute(name);
      else el?.setAttribute(name, value);
    veil.current?.classList.toggle('clear', clear);
    if (tab.current) tab.current.style.display = keeps ? 'none' : '';
  }, []);
  const shut = (): void => {
    voice.abort();
    voice.clearNotice();
    cmd.c.type('');
    cmd.c.close();
    pick(null);
    field.current?.blur();
  };
  useSaid(s.open ? s.hint : null, shut);
  const came = useRef(again);
  useOnLayout([again], () => {
    // Once for each time they come back, and not when the page is only shown again.
    if (came.current === again) return;
    came.current = again;
    if (!again) return;
    if (again.words === null) {
      if (cmd.c.read().open) shut();
      return;
    }
    const el = field.current;
    pick(null);
    cmd.c.open();
    cmd.c.type(again.words);
    if (!el) return;
    el.focus({ preventScroll: true });
    // In the field at once, with the place they write at behind it.
    el.value = again.words;
    el.setSelectionRange(el.value.length, el.value.length);
  });
  const toggleVoice = (e: MouseEvent): void => {
    e.preventDefault();
    e.stopPropagation();
    if (!cmd.c.read().open) {
      pick(null);
      cmd.c.open();
      if (cmd.c.read().text) cmd.c.type('');
    }
    field.current?.focus();
    voice.toggle();
  };
  const onPress = useEffectEvent((e: KeyboardEvent): void => {
    // The door lies over this page: what is typed there is no word for this line.
    if (composing(e) || field.current?.closest('[inert]')) return;
    const el = document.activeElement,
      mine = el === field.current,
      inField = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      // Held a little long it is still one press.
      if (e.repeat) return;
      if (mine && cmd.c.read().open) shut();
      else {
        field.current?.focus();
        field.current?.select();
      }
      return;
    }
    if (hands.current?.before(e, mine)) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    // A letter goes to the line, a digit to the amount that is open.
    if (!inField && /^[\d.]$/.test(e.key)) {
      [...document.querySelectorAll<HTMLElement>('.glass [data-main]')]
        .reverse()
        .find((f) => f.offsetParent && !f.closest('[hidden],[inert]'))
        ?.focus({ preventScroll: true });
      return;
    }
    if (!mine && !inField && e.key.length === 1 && /[a-z/$]/i.test(e.key)) {
      field.current?.focus();
      if (e.key === '/') e.preventDefault();
      return;
    }
    if (e.key === 'Escape' && cmd.c.read().open && !mine && line.current?.contains(el)) {
      e.preventDefault();
      e.stopPropagation();
      voice.abort();
      if (cmd.c.read().text) {
        cmd.c.type('');
        field.current?.focus();
      } else shut();
      return;
    }
    if (!mine) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (voice.state.status === 'confirm-download') {
        voice.dismissDownload();
        return;
      }
      if (voice.state.status === 'listening' || voice.state.status === 'checking') voice.abort();
      if (cmd.c.read().text) cmd.c.type('');
      else shut();
    } else if (hands.current) hands.current.press(e);
    else if (e.key === 'Enter' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      // Nothing stands there yet that could be meant.
      e.preventDefault();
      e.stopPropagation();
    }
  });
  useEffect(() => {
    const press = (e: KeyboardEvent): void => onPress(e);
    addEventListener('keydown', press, true);
    return () => removeEventListener('keydown', press, true);
  }, []);
  return (
    <>
      {s.open ? (
        <div
          className="veil soft"
          ref={veil}
          onPointerDown={(e) => {
            e.preventDefault();
            shut();
          }}
        />
      ) : null}
      <div className={`palette${s.open ? ' open' : ''}`} ref={line} onPointerEnter={() => Found.near()}>
        <Pane as="div" className="say" r={8} edge={15}>
          <label data-goes="search">
            <Sign of="find" />
            <span className="typed">
              <input
                ref={field}
                value={s.text}
                data-open=""
                placeholder={placeholder}
                aria-label="Search or say what to do"
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={false}
                autoComplete="off"
                spellCheck={false}
                onFocus={() => {
                  if (!cmd.c.read().open) {
                    pick(null);
                    cmd.c.open();
                    // What was done a moment ago would stand here unmarked, and the next words would be typed behind it.
                    if (cmd.c.read().text) cmd.c.type('');
                  }
                }}
                onPaste={() => {
                  if (voice.state.status === 'listening' || voice.state.status === 'checking') voice.abort();
                  voice.clearNotice();
                }}
                onDropCapture={() => {
                  if (voice.state.status === 'listening' || voice.state.status === 'checking') voice.abort();
                  voice.clearNotice();
                }}
                onChange={(e) => {
                  if (voice.state.status === 'listening' || voice.state.status === 'checking') voice.abort();
                  voice.clearNotice();
                  if (!cmd.c.read().open) cmd.c.open();
                  cmd.c.type(e.target.value);
                  // The line may be back since it failed.
                  if (found.failed) Found.near();
                }}
              />
              {s.ghost ? (
                <span className="ghost" aria-hidden>
                  <i>{s.text}</i>
                  {s.ghost}
                </span>
              ) : null}
            </span>
            {/* "Keep it so" stands here, in the row of the field. */}
            <span ref={keep} style={{ display: 'contents' }} />
            {s.ghost ? <kbd ref={tab}>Tab</kbd> : null}
            {voice.supported ? (
              <span className="voice-bar">
                {s.open && voice.multiLang ? (
                  <button
                    type="button"
                    className="voice-lang"
                    aria-label={`Speech language: ${voice.state.lang === 'de-DE' ? 'German' : 'English'}. Switch language`}
                    title={voice.state.lang === 'de-DE' ? 'Switch voice to English' : 'Switch voice to German'}
                    onPointerDown={(e) => e.preventDefault()}
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      voice.setLang(voice.state.lang === 'de-DE' ? 'en-US' : 'de-DE');
                    }}
                  >
                    {voice.state.lang === 'de-DE' ? 'DE' : 'EN'}
                  </button>
                ) : null}
                <button
                  type="button"
                  className={`voice-btn${voice.state.status === 'listening' ? ' listening' : ''}`}
                  aria-label="Speak a trade (on-device)"
                  aria-pressed={voice.state.status === 'listening'}
                  aria-busy={voice.state.status === 'downloading' || undefined}
                  title={voice.state.status === 'listening' ? 'Stop listening' : 'Speak a trade (on-device)'}
                  onPointerDown={(e) => e.preventDefault()}
                  onClick={toggleVoice}
                >
                  <Sign of="mic" />
                  {voice.state.status === 'listening' ? <span>Listening</span> : null}
                  {voice.state.status === 'downloading' ? <span>Loading…</span> : null}
                </button>
              </span>
            ) : null}
            <kbd>{s.open ? 'Esc' : keys('mod+K')}</kbd>
          </label>
        </Pane>
        {found.is && (draws || s.open) ? (
          <found.is
            {...{ plug, go, held: cmd.c, s, home, reviewing, own, pick, voice, suggestion, field, line, keep, hands, shut, show }}
          />
        ) : s.open ? (
          <Coming way={found} />
        ) : null}
      </div>
    </>
  );
}
/** What stands under the line until its file is here: the same sheet, so that nothing jumps when the answers take its place. */
function Coming({ way }: { way: Way<FoundProps> }): JSX.Element {
  const lens = useLens<HTMLDivElement>(12, 24, 56);
  return (
    <div className="found sheet" ref={lens.ref} style={lens.style} aria-busy={!way.failed}>
      {lens.filter}
      <div className="a-none later">
        <p role={way.failed ? 'alert' : 'status'}>{way.failed ? 'The search didn’t load.' : 'Opening…'}</p>
        {way.failed ? (
          <div>
            <button type="button" onPointerDown={(e) => e.preventDefault()} onClick={way.again}>
              Try again
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
