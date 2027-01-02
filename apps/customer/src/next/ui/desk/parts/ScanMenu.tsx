import { useEffect, useState } from 'react';
import { useBench } from '../boxes/Boxes';
import { settingsHere } from './scan-charts';
import { Pop } from '../boxes/Pop';
import { plainly } from '../../../base/command/number-read.ts';
import { Icon, usePlug, useShell } from '../core';
import { useWatchedScans, watchOf } from './scan-watch';
import {
  alike,
  SCAN_ALERT,
  amountOf,
  called,
  conditionWords,
  FLOOR_WORDS,
  FLOORS,
  HOW,
  METRICS,
  MOST,
  NAME_LENGTH,
  nameOf,
  opened,
  STARTS,
  useScans,
  withScan,
  type Condition,
  type Floor,
  type Metric,
  type Scan,
  type ScannerChosen,
  type Settled,
} from './scans';
import type { Span } from './scanner-rules';

export interface Tally {
  /** How many markets the conditions are asked of. */
  of: number;
  match: number;
  unknown: number;
  /** How many meet each condition by itself. Null: of none of them is it known, which is not the same as none. */
  each: Partial<Record<Metric, number | null>>;
}
interface Props {
  set: Settled;
  scan: string | undefined;
  tally: Tally | null;
  narrow: boolean;
  take: (next: ScannerChosen) => void;
}

/** One small button in the head: what this panel is asked for, and the scans that were given a name. */
export function ScanMenu(props: Props) {
  const { set, scan, narrow } = props,
    { scans } = useScans(),
    from = scans.find((one) => one.id === scan),
    changed = !!from && !alike(from.set, set),
    n = set.when.length,
    asks = n === 1 ? '1 condition' : `${n} conditions`,
    face = from?.name ?? (n ? (narrow ? String(n) : asks) : '');
  return (
    <Pop
      kind="scanPop"
      className={'scanFace' + (face ? ' on' : '')}
      label={
        from
          ? `Scan: ${from.name}${changed ? ', changed since it was saved' : ''}`
          : n
            ? `Scans, ${asks} not saved`
            : 'Scans and conditions'
      }
      face={
        <>
          <Icon name="settings" size={13} />
          {face && <span>{face}</span>}
          {changed && <small>edited</small>}
        </>
      }
    >
      {(close) => <Choices {...props} close={close} />}
    </Pop>
  );
}

const parse = (typed: string): number | null => {
  const v = plainly(typed.trim().replace('−', '-'));
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(v)) return null;
  const n = Number(v);
  return Math.abs(n) <= MOST ? n : null;
};
function Ask({
  of,
  span,
  one,
  count,
  put,
}: {
  of: Metric;
  span: Span;
  one: Condition | undefined;
  count: number | null | undefined;
  put: (next: Condition | null) => void;
}) {
  const how = HOW[of],
    name = how.name(span),
    rising = of === 'volumeChange',
    [typed, type] = useState<string | null>(null),
    bad = typed !== null && parse(typed) === null;
  return (
    <div className="ask" role="group" aria-label={name}>
      <span>{name}</span>
      <span className="pick">
        <select
          aria-label={rising ? 'Volume vs previous closed hour' : `${name}: any, at least or at most, above or below`}
          value={one?.way ?? ''}
          onChange={(e) => {
            type(null);
            const way = e.target.value as Condition['way'] | '';
            put(way ? { of, way, than: one?.than ?? how.first } : null);
          }}
        >
          <option value="">Any</option>
          {rising ? (
            <option value="above">Rising</option>
          ) : (
            <>
              <option value="least">At least</option>
              <option value="most">At most</option>
              <option value="above">Above</option>
              <option value="below">Below</option>
            </>
          )}
        </select>
        <Icon name="down" size={11} />
      </span>
      {one && (
        <>
          {rising ? (
            <span />
          ) : (
            <label className="than">
              {how.unit === '$M' && '$'}
              <input
                aria-label={`${name}, ${how.unit === '$M' ? 'millions of dollars' : how.unit === '×' ? 'times its usual hour' : how.unit === '' ? 'points' : 'percent'}`}
                aria-invalid={bad || undefined}
                title={bad ? `Not a number. ${amountOf(one)} still counts` : undefined}
                inputMode="decimal"
                autoComplete="off"
                value={typed ?? String(one.than)}
                onChange={(e) => {
                  type(e.target.value);
                  const than = parse(e.target.value);
                  if (than !== null && than !== one.than) put({ ...one, than });
                }}
                onBlur={() => type(null)}
              />
              {how.unit === '$M' ? 'M' : how.unit}
            </label>
          )}
          <small title={count == null ? 'Not known yet' : `${count} meet this one by itself`}>{count ?? '–'}</small>
        </>
      )}
    </div>
  );
}

function Choices({ set, scan, tally, take, close }: Props & { close: () => void }) {
  const { popup } = useShell(),
    bench = useBench(),
    charts = bench && settingsHere(bench.store),
    { scans, edit, refresh, newest } = useScans(),
    from = scans.find((one) => one.id === scan),
    [name, call] = useState(from?.name ?? ''),
    [gone, went] = useState<{ one: Scan; at: number } | null>(null),
    [loose, warn] = useState(false),
    [notice, tell] = useState(''),
    { scanAlerts } = usePlug(),
    watched = useWatchedScans(usePlug());
  const bell = async (one: Scan, on: boolean): Promise<void> => {
    const now = watched?.find((x) => x.scanId === one.id),
      answer = await (on ? scanAlerts!.start({ id: one.id, name: one.name, ask: one.set }) : now && scanAlerts!.remove(now.id));
    if (answer) tell('words' in answer ? answer.words : `Stopped watching ${one.name}.`);
  };
  // While this is open it also shows what another tab saves.
  useEffect(refresh);
  const wish = nameOf(name),
    there = called(scans, wish),
    keep = charts ?? there?.charts,
    stands = !!there && alike(there.set, set) && JSON.stringify(there.charts) === JSON.stringify(keep),
    does = !there ? 'Save' : stands ? 'Saved' : there.id === scan ? 'Update' : 'Replace';
  const ask = (next: Partial<Settled>) => take({ ...set, ...next, ...(scan ? { scan } : {}) });
  const current = (one: Scan | undefined, byName = false) => {
    const latest = newest();
    const same = latest.find((x) => x.id === one?.id);
    if (JSON.stringify(one) === JSON.stringify(same) && (!byName || called(latest, wish) === same)) return true;
    refresh();
    tell('Saved scans changed. Check the name and rules again.');
    return false;
  };
  const save = () => {
    if (!wish || stands || there?.set.unsupported || !current(there, true)) return;
    const one: Scan = {
        id: there?.id ?? Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
        name: there?.name ?? wish,
        set,
        ...(keep ? { charts: keep } : {}),
      },
      keeps = edit((all) => withScan(all, one));
    // Whoever watches it hears of what it asks now.
    if (watched?.some((x) => x.scanId === one.id && !x.paused) && set.when.length) void bell(one, true);
    take(opened(one));
    if (keeps) close();
    else warn(true);
  };
  return (
    <>
      {scans.length > 0 && (
        <div className="scanList" role="group" aria-label="Your scans">
          {scans.map((one) => (
            <div key={one.id}>
              <button
                type="button"
                aria-pressed={one.id === scan}
                aria-disabled={!!one.set.unsupported}
                title={one.set.unsupported || one.set.when.map((x) => conditionWords(x, one.set.span)).join(' · ') || 'No conditions'}
                onClick={() => {
                  if (one.set.unsupported) return tell(one.set.unsupported);
                  if (!current(one)) return;
                  take(opened(one));
                  close();
                }}
              >
                <span>{one.name}</span>
                {one.set.unsupported && <small>Unsupported</small>}
                {one.id === scan && <Icon name="check" size={12} />}
              </button>
              {scanAlerts && watched && !one.set.unsupported && one.set.when.length > 0 && (
                <button
                  type="button"
                  className="tool"
                  aria-pressed={!!watchOf(watched, one)}
                  aria-label={`New match alerts for ${one.name}`}
                  title={watchOf(watched, one) ? 'Turn off match alerts' : SCAN_ALERT}
                  onClick={() => {
                    if (current(one)) void bell(one, !watchOf(watched, one));
                  }}
                >
                  <Icon name="bell" size={12} />
                </button>
              )}
              {!one.set.unsupported && (
                <button
                  type="button"
                  className="tool"
                  aria-label={`Find ${one.name} in Search`}
                  title="Open in Search for charts and notifications"
                  onClick={() => {
                    if (!current(one)) return;
                    close();
                    // Ask for a scan even when its name reads like an order. The person still chooses the action.
                    popup('search', 'scan ' + one.name);
                  }}
                >
                  <Icon name="search" size={12} />
                </button>
              )}
              <button
                type="button"
                className="tool"
                aria-label={`Remove ${one.name}`}
                title={`Remove ${one.name}`}
                onClick={() => {
                  if (!current(one)) return;
                  went({ one, at: scans.indexOf(one) });
                  edit((all) => all.filter((x) => x.id !== one.id));
                  if (watched?.some((x) => x.scanId === one.id)) void bell(one, false);
                }}
              >
                <Icon name="close" size={10} />
              </button>
            </div>
          ))}
        </div>
      )}
      {notice && <small role="status">{notice}</small>}
      {gone && (
        <button
          type="button"
          className="scanBack"
          onClick={() => {
            edit((all) => (all.some((x) => x.id === gone.one.id) ? all : [...all.slice(0, gone.at), gone.one, ...all.slice(gone.at)]));
            went(null);
          }}
        >
          Bring back {gone.one.name}
        </button>
      )}
      <div className="scanStart" role="group" aria-label="Start from">
        <small>Start</small>
        {STARTS.map((one) => (
          <button
            key={one.name}
            type="button"
            title={one.set.when.map((x) => conditionWords(x, one.set.span)).join(' · ')}
            onClick={() => {
              take(one.set);
              call(one.name);
            }}
          >
            {one.name}
          </button>
        ))}
      </div>
      <div className="asks">
        {set.which !== 'list' && set.which !== 'held' && (
          <div className="ask">
            <span>24h volume</span>
            <span className="pick">
              <select aria-label="24h volume, at least" value={set.floor} onChange={(e) => ask({ floor: Number(e.target.value) as Floor })}>
                {FLOORS.map((one, i) => (
                  <option key={one} value={one}>
                    {one ? FLOOR_WORDS[i] : 'Any'}
                  </option>
                ))}
              </select>
              <Icon name="down" size={11} />
            </span>
          </div>
        )}
        {METRICS.map((of) => (
          <Ask
            key={of}
            of={of}
            span={set.span}
            one={set.when.find((x) => x.of === of)}
            count={tally?.each[of]}
            put={(next) => ask({ when: [...set.when.filter((x) => x.of !== of), ...(next ? [next] : [])] })}
          />
        ))}
        <div className="ask">
          <span>Charts</span>
          <span className="pick">
            <select
              aria-label="Independent chart limit"
              value={set.chartLimit ?? ''}
              onChange={(e) => {
                const { chartLimit, ...rest } = set;
                if (e.target.value) ask({ chartLimit: 3 });
                else if (chartLimit) take({ ...rest, ...(scan ? { scan } : {}) });
              }}
            >
              <option value="">All</option>
              <option value="3">Top 3</option>
            </select>
            <Icon name="down" size={11} />
          </span>
        </div>
      </div>
      <div className="scanSum">
        <small>
          {tally && set.when.length
            ? `${tally.match} of ${tally.of} match${tally.unknown ? ` · ${tally.unknown} unknown` : ''}`
            : 'No conditions'}
        </small>
        {(set.when.length > 0 || scan) && (
          <button
            type="button"
            onClick={() => {
              take({});
              call('');
            }}
          >
            Clear
          </button>
        )}
      </div>
      {charts ? (
        <div className="scanSum">
          <small title={charts.map((c) => c.step).join(' · ')}>
            Saves intervals and studies · {charts.length === 1 ? '1 chart' : `${charts.length} charts`}
          </small>
        </div>
      ) : (
        <div className="scanSum">
          <small>{there?.charts ? 'Keeps the saved chart settings' : 'Add an independent chart to save its studies'}</small>
        </div>
      )}
      <form
        className="scanSave"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <div className="field">
          <input
            aria-label="Name of this scan"
            placeholder="Name this scan"
            maxLength={NAME_LENGTH}
            autoComplete="off"
            value={name}
            onChange={(e) => call(e.target.value)}
          />
        </div>
        <button type="submit" disabled={!wish || stands || !!there?.set.unsupported}>
          {does}
        </button>
      </form>
      {there?.set.unsupported && <small role="status">{there.set.unsupported} Choose another name.</small>}
      {loose && (
        <small role="status" className="warn">
          This browser keeps nothing, so the scan is gone when you leave the page.
        </small>
      )}
    </>
  );
}
