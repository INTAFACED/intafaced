/** The card behind the gear. Its file comes once the desk stands, and at the latest with the press that opens it. */
import { useSyncExternalStore } from 'react';
import { keys } from '../../base/keys';
import { pageSize } from '../../base/size';
import { Card } from './card';
import { ChecklistSetting } from './checklist';
import { Pair, useShell, type DeskOptions } from './core';
import { Leverage, Switch } from './look';
import { OneClickSetting } from './one-click-go';
import './settings.css';
import { SlippageSetting } from './slippage';
import { AlertSound } from './parts/AlertSound';
import { chime, defaults, useTicketOptions } from './parts/Preferences';

export function Settings() {
  const { settings, setSettings, popup } = useShell();
  const labels: Partial<Record<keyof DeskOptions, string>> = { volume: 'Volume bars', levels: 'Positions and orders on chart' };
  return (
    <Card title="Desk settings">
      {(Object.keys(labels) as (keyof DeskOptions)[]).map((k) => (
        <Switch key={k} label={labels[k]!} on={settings[k]} change={(on) => setSettings({ ...settings, [k]: on })} />
      ))}
      <DeskSize />
      <div className="spread">
        <button className="minor" onClick={() => popup('keys')}>
          Trading keys
        </button>
      </div>
      <AlertSound />
      <TicketOptions />
      <SlippageSetting />
      <OneClickSetting />
      <ChecklistSetting />
      <div className="facts">
        <Pair name="Search and trade">{keys('mod K')}</Pair>
        <Pair name="Switch market">↑ ↓</Pair>
        <Pair name="Review a close">Hold F</Pair>
        <Pair name="Set a limit">Click a price</Pair>
      </div>
    </Card>
  );
}
/** Here for whoever doesn't know its keys. Where somebody else holds the size of the page there is nothing to change. */
function DeskSize() {
  const size = useSyncExternalStore(pageSize.watch, pageSize.read);
  return size === null ? null : (
    <div className="spread">
      Size of the desk
      <span className="deskSize">
        <button aria-label="Smaller" onClick={() => pageSize.step(-1)}>
          <kbd>−</kbd>
        </button>
        <button title="Back to the first size" onClick={() => pageSize.step(0)}>
          {Math.round(size * 100)}%
        </button>
        <button aria-label="Bigger" onClick={() => pageSize.step(1)}>
          <kbd>=</kbd>
        </button>
      </span>
    </div>
  );
}
const same = (now: typeof defaults): boolean =>
  now.kind === defaults.kind &&
  now.leverage === defaults.leverage &&
  now.sounds === defaults.sounds &&
  now.sizes.join() === defaults.sizes.join();
export function TicketOptions() {
  const [options, set] = useTicketOptions();
  return (
    <div className="facts ticketPreferences">
      <b>Order defaults</b>
      <label className="spread">
        Order type
        <select value={options.kind} onChange={(e) => set({ ...options, kind: e.target.value as typeof options.kind })}>
          <option value="market">Market</option>
          <option value="limit">Limit</option>
        </select>
      </label>
      <Leverage
        name="Default leverage"
        value={options.leverage}
        change={(leverage) => set({ ...options, leverage })}
        choices={[1, 2, 3, 4, 5, 10, 15, 20, 25, 30, 40, 50]}
      />
      <small>Open positions keep their leverage.</small>
      <div className="spread sizeButtons">
        Sizes
        <span>
          {options.sizes.map((value, i) => (
            <select
              key={i}
              value={value}
              aria-label={'Size button ' + (i + 1)}
              onChange={(e) => set({ ...options, sizes: options.sizes.map((n, j) => (j === i ? Number(e.target.value) : n)) })}
            >
              {[1, 2, 5, 10, 15, 20, 25, 30, 40, 50, 60, 70, 75, 80, 90, 100].map((n) => (
                <option key={n} value={n} disabled={n !== value && options.sizes.includes(n)}>
                  {n}%
                </option>
              ))}
            </select>
          ))}
        </span>
      </div>
      <Switch
        label="Fill and refusal sounds"
        on={options.sounds}
        change={(sounds) => {
          if (sounds) chime('fill');
          set({ ...options, sounds });
        }}
      />
      {/* Dark while there is nothing to bring back: a press that changes nothing looks broken. */}
      <button className="minor" disabled={same(options)} onClick={() => set(defaults)}>
        Reset defaults
      </button>
    </div>
  );
}
