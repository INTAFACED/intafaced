import { useState, useSyncExternalStore } from 'react';
import { pageSize } from '../../base/size';
import { Icon, Pair, useShell, useStored } from './core';
import { Card, Window } from './card';
import { HELD, keys as sign, listed, saved as asSaved } from '../../base/keys';
import { defaults, keysOf, shortcut } from './shortcuts';
import './shortcuts.css';

export { DeskKeys } from './DeskKeys';

export function Shortcuts({ guide }: { guide: boolean }) {
  return guide ? <KeyGuide /> : <Keys />;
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
          <b>Selected chart</b>
          {row('Interval', sign('15 enter'))}
          {row('Market', sign('SOL enter'))}
          {row('Keys back to the order', 'Esc')}
          {row('Limit price', 'Press the price scale')}
          {row('Alert at the pointer', sign('alt A'))}
          {row('Newest candle', sign('alt R'))}
          {row('Undo', sign('mod Z'))}
          {row('Redo', sign('Ctrl Y'))}
        </section>
        <section>
          <b>Boxes</b>
          {row('Find a box', sign('alt arrows'))}
          {row('Move a box', sign('alt shift arrows'))}
          {row('Resize width', sign('alt [ ]'))}
          {row('Resize height', sign('alt shift [ ]'))}
          {row('Fill desk', sign('alt Enter'))}
          {row('Next tab', sign('alt G'))}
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
