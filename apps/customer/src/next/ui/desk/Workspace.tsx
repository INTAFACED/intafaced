import {
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from 'react';
import { DeskEntry } from '../../base/desk-entry';
import { pageSize } from '../../base/size';
import { base, Icon, Pair, useFeed, usePlug, useShell, useStored, val } from './core';
import { Card, Window } from './card';
import { HELD, keys as sign, listed, saved as asSaved } from '../../base/keys';
import { useStopMove } from './parts/StopKeys';
import { defaults, keysOf, shortcut } from './shortcuts';

/** Something lies over the desk, also while its files are still on their way: then no key belongs to the desk. */
const OVER = '.summit dialog[open], .summit .workArea[inert], .summit :popover-open, .summit [role=menu]';
function editing(e: KeyboardEvent) {
  return (
    e.repeat ||
    e.defaultPrevented ||
    e.isComposing ||
    !!document.querySelector(OVER) ||
    (e.target instanceof Element && !!e.target.closest('input,textarea,select,[contenteditable=true],[role=listbox]'))
  );
}
export function Keys() {
  const [enabled, on] = useStored('keys-enabled', true);
  const [saved, set] = useStored('keys', defaults),
    keys = keysOf(saved);
  const [rebind, listen] = useState(''),
    [problem, tell] = useState('');
  return (
    <Card title="Shortcuts">
      <label className="spread">
        Enable trading keys
        <input type="checkbox" checked={enabled} onChange={() => on(!enabled)} />
      </label>
      {problem && <p className="warn">{problem}</p>}
      <div className="facts">
        {Object.entries(keys).map(([action, key]) => (
          <Pair key={action} name={action}>
            <button
              className="shortcut"
              onClick={() => {
                listen(action);
                tell('');
              }}
              onBlur={() => listen('')}
              onKeyDown={(e) => {
                if (action !== rebind) return;
                const chord = shortcut(e.nativeEvent);
                e.preventDefault();
                e.stopPropagation();
                if (e.key === 'Escape') {
                  listen('');
                  return;
                }
                if (!chord) return;
                if (
                  e.altKey ||
                  chord === HELD + 'K' ||
                  chord === '/' ||
                  e.key === '?' ||
                  ['TAB', 'ENTER', ' ', 'ESCAPE', 'ARROWUP', 'ARROWDOWN'].includes(chord) ||
                  (chord.startsWith(HELD) && action !== 'Shortcuts') ||
                  Object.entries(keys).some(([k, v]) => k !== action && v === chord)
                ) {
                  tell('Choose an unused key without a modifier or with Shift.');
                  return;
                }
                set({ ...keys, [action]: chord });
                listen('');
                tell('');
              }}
            >
              <kbd>{rebind === action ? 'Press a key' : key ? asSaved(key) : 'None'}</kbd>
            </button>
          </Pair>
        ))}
      </div>
      <button className="minor" onClick={() => set(defaults)}>
        Restore defaults
      </button>
    </Card>
  );
}
/** The chart with the keyboard, never one under a resting pointer: that must not retarget a trade. */
const chartInFocus = () => document.activeElement?.closest<HTMLElement>('.summit .chart');
/**
 * The market of that chart, for as long as it has the keyboard. The button that names it can take the keyboard without changing what it says, and so
 * can a window over the desk, where no key belongs to the desk until it is gone.
 */
function useChartInFocus(market: string, button: RefObject<HTMLButtonElement | null>) {
  const [id, set] = useState<string | null>(null);
  useLayoutEffect(() => {
    // A chart also takes another market, or leaves the desk, without a word from the focus.
    const changes = new MutationObserver(changed),
      desk = document.querySelector('.summit .workArea'),
      wakes = new MutationObserver(changed);
    if (desk) wakes.observe(desk, { attributeFilter: ['inert'] });
    function look() {
      const chart = chartInFocus();
      changes.disconnect();
      if (chart)
        for (let at = document.activeElement; at; at = at.parentElement)
          changes.observe(at, { childList: true, attributeFilter: ['data-market'] });
      set(chart?.dataset.market ?? null);
    }
    function changed() {
      if (!desk?.hasAttribute('inert') && (!button.current || document.activeElement !== button.current)) look();
    }
    const moved = (e: FocusEvent) => {
      // On its way to another place, which says so itself.
      if (e.type === 'focusin' || !e.relatedTarget) changed();
    };
    look();
    document.addEventListener('focusin', moved);
    document.addEventListener('focusout', moved);
    return () => {
      changes.disconnect();
      wakes.disconnect();
      document.removeEventListener('focusin', moved);
      document.removeEventListener('focusout', moved);
    };
  }, [market, button]);
  return id;
}
export function DeskKeys() {
  const { market, review, popup, prepare, tell } = useShell(),
    p = usePlug(),
    positions = useFeed(p.positions);
  const [enabled] = useStored('keys-enabled', true),
    [saved] = useStored('keys', defaults),
    keys = keysOf(saved),
    { takers } = useStopMove();
  const timer = useRef<number | null>(null),
    [holding, set] = useState<string | null>(null);
  const button = useRef<HTMLButtonElement>(null),
    chart = useChartInFocus(market, button),
    named = chart ?? market;
  const stop = useCallback(() => {
    if (timer.current != null) window.clearTimeout(timer.current);
    timer.current = null;
    set(null);
  }, []);
  const start = useCallback(
    (id: string) => {
      const has = val(p.positions.read())?.some((r) => r.market === id);
      if (p.mode === 'watching' || !has || timer.current != null || document.querySelector(OVER)) return;
      set(id);
      timer.current = window.setTimeout(() => {
        stop();
        if (!document.hidden && !document.querySelector(OVER))
          review({ do: 'close', market: id, share: '1', kind: 'market', orders: 'cancel' });
      }, 650);
    },
    [p, review, stop],
  );
  // The keys, the market and the positions are read when a key is pressed.
  const down = useEffectEvent((e: KeyboardEvent) => {
    if (editing(e) || !enabled) return;
    const chord = shortcut(e),
      action = chord && Object.keys(keys).find((k) => keys[k] === chord);
    if (!action || (action !== 'Shortcuts' && (e.ctrlKey || e.altKey || e.metaKey))) return;
    const id = button.current && document.activeElement === button.current ? named : (chartInFocus()?.dataset.market ?? market);
    e.preventDefault();
    if (action === 'Close market') {
      start(id);
      return;
    }
    if (action === 'Settings' || action === 'Shortcuts') {
      popup(action === 'Settings' ? 'settings' : 'keys');
      return;
    }
    if (timer.current != null || p.mode === 'watching') return;
    if (action === 'Close all') {
      review({ do: 'close all' });
      return;
    }
    if (action === 'Close half' || action === 'Reverse position') {
      if (!val(p.positions.read())?.some((r) => r.market === id)) return;
      review(action === 'Close half' ? { do: 'close', share: '0.5', kind: 'market', market: id } : { do: 'flip', market: id });
      return;
    }
    if (action === 'Move stop' || action === 'Stop to entry with fees') {
      const position = val(p.positions.read())?.find((r) => r.market === id),
        to = action === 'Move stop' ? 'stop' : 'entry';
      if (!position) tell('No open ' + base(id) + ' position.', true);
      // Where no list of positions stands on the desk, the window for its exits has the same review behind it.
      else if (![...takers].some((take) => take(id, to)))
        popup({ edit: position, ...(to === 'entry' && position.breakEven ? { stop: position.breakEven } : {}) });
      return;
    }
    prepare({ action, market: id });
  });
  const keyMap = JSON.stringify(keys);
  const entry = useContext(DeskEntry);
  const arrive = useEffectEvent(() => {
    const action = entry?.take(keys);
    if (action && enabled && p.mode !== 'watching' && !document.querySelector('.summit .workArea[inert]')) {
      prepare({ action, market });
    }
  });
  useLayoutEffect(() => arrive(), [entry]);
  useEffect(() => {
    const press = (e: KeyboardEvent) => down(e);
    function release(e: KeyboardEvent) {
      if (!e.repeat) stop();
    }
    window.addEventListener('keydown', press);
    window.addEventListener('keyup', release);
    window.addEventListener('blur', stop);
    document.addEventListener('visibilitychange', stop);
    return () => {
      window.removeEventListener('keydown', press);
      window.removeEventListener('keyup', release);
      window.removeEventListener('blur', stop);
      document.removeEventListener('visibilitychange', stop);
      stop();
    };
    // Another market, other keys or a switch lets go of a key that is held.
  }, [market, keyMap, enabled, start, stop, popup, prepare]);
  if (p.mode === 'watching' || (!holding && !val(positions)?.some((r) => r.market === named))) return null;
  return (
    <button
      ref={button}
      className={'dangerAction ' + (holding ? 'holding warn' : '')}
      onPointerDown={(e) => {
        if (e.button === 0) start(named);
      }}
      onMouseDown={(e) => {
        // A press leaves the keyboard in the chart, so that the next one means the same market.
        if (chart) e.preventDefault();
      }}
      onPointerCancel={stop}
      onPointerUp={stop}
      onPointerLeave={stop}
      onClick={(e) => {
        if (!e.detail) review({ do: 'close', market: named, share: '1', kind: 'market', orders: 'cancel' });
      }}
    >
      {holding ? 'Release to cancel' : (enabled ? 'Hold ' + keys['Close market'] : 'Hold') + ' to review closing ' + base(named)}
    </button>
  );
}
export function KeyGuide() {
  const { popup } = useShell(),
    sized = useSyncExternalStore(pageSize.watch, pageSize.read) !== null;
  const [enabled] = useStored('keys-enabled', true),
    [saved] = useStored('keys', defaults);
  const keys = keysOf(saved);
  const row = (label: string, chord: string) => (
    <Pair name={label} key={label}>
      <kbd>{listed(chord)}</kbd>
    </Pair>
  );
  return (
    <Window title="Shortcuts" kind="keyGuide" close={() => popup(null)}>
      <div className="keyColumns">
        <section>
          <b>Navigate</b>
          {row('Search', sign('mod K or /'))}
          {row('Next market', '↓')}
          {row('Previous market', '↑')}
          {row('Actions in search', sign('mod K'))}
          {row('Use suggestion', 'Tab')}
          {row('Go back', 'Esc')}
          {row('Show keys', '?')}
          {sized && (
            <>
              {row('Smaller or bigger', '− =')}
              {row('First size', '0')}
            </>
          )}
          <b>Change a number</b>
          {row('One step', '↑ ↓ or wheel')}
          {row('Ten steps', 'Shift + ↑ ↓')}
          {row('Drag the label', '← →')}
          {row('Thousands', '2k')}
          {row('Available', '0.5%')}
          {row('Calculate', '=1000/3')}
        </section>
        <section>
          <b>Trading {enabled ? '' : '· Off'}</b>
          {Object.entries(keys)
            .filter(([name, k]) => k && !name.startsWith('Size '))
            .map(([name, k]) => row(name, name === 'Close market' ? 'Hold ' + k : k))}
          {row('Move stop on focused position', 'S')}
          {row('Review order', 'Enter')}
          <small>Each order opens for review.</small>
        </section>
        <section>
          <b>Size {enabled ? '' : '· Off'}</b>
          {Object.entries(keys)
            .filter(([name, k]) => k && name.startsWith('Size '))
            .map(([name, k]) => row(name, k))}
          <button className="minor" onClick={() => popup('keys')}>
            Change keys <Icon name="right" size={12} />
          </button>
        </section>
        <section>
          <b>Boxes</b>
          {row('Find a box', sign('alt arrows'))}
          {row('Move a box', sign('alt shift arrows'))}
          {row('Resize width', sign('alt [ ]'))}
          {row('Resize height', sign('alt shift [ ]'))}
          {row('Fill desk', sign('alt Enter'))}
          {row('Next tab', sign('alt T'))}
          {row('Box menu', sign('alt M'))}
          {row('Add a box', sign('alt N'))}
          {row('Duplicate', sign('alt D'))}
          {row('Close box', sign('alt W'))}
          {row('Pop out', sign('alt O'))}
          {row('Switch desk', sign('alt 1–9'))}
          {row('Save as', sign('alt S'))}
          {row('Back from a trade', sign('alt B'))}
          {row('Undo layout', sign('alt Z'))}
          {row('Redo layout', sign('alt shift Z'))}
        </section>
      </div>
    </Window>
  );
}
