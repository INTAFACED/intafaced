import { useChange } from './change';
import { dollars } from '../../base/dollars.ts';
import { aheadAt, sinceAt, STOP_SAYS, stopOf } from '../../base/exits.ts';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Market, Step, Draft, Plug } from '../../plug';
import { type Box, type Place, useCommand } from '../../base/command';
import { feesPlace } from '../../base/nowhere';
import { pageSize } from '../../base/size';
import {
  base,
  mostTraded,
  cash,
  costs,
  makes,
  Icon,
  Pair,
  State,
  marketName,
  pct,
  price,
  Tabs,
  tone,
  units,
  useFeed,
  usePlug,
  useQuote,
  useShell,
  val,
} from './core';
import { asMeant } from './parts/plan';
import { ChartPreview, usePreviewMarket } from './ChartPreview';
import { Window } from './look';
import { parts, useBench, useDesk } from './boxes/Boxes';
import { saveAs } from './boxes/keys';
import { useCharts } from './boxes/DeskBar';
import { charts, COUNTS } from './boxes/desks';
import { type ChartChoice, chartPart, Spark, STUDIES, useBars } from './chart';
import { RowView } from './CommandRow';
import { useDeskWords } from './boxes/words';
import { WaitCard } from './waits';
import mark from './mark.svg';

function PriceCard({ m, open }: { m: Market; open: () => void }) {
  const quote = useQuote(m.id),
    q = val(quote);
  const change = useChange(m, q);
  const [range, set] = useState('1D');
  const [s] = useBars(m.id, ({ '1D': '1h', '1W': '4h', '1M': '1d', '1Y': '1w' } as Record<string, Step>)[range]!);
  const series = val(s)?.slice(-({ '1D': 25, '1W': 43, '1M': 31, '1Y': 53 } as Record<string, number>)[range]!);
  return (
    <>
      <div className="spread inkline">
        Price <State of={s} />
        <Tabs items={['1D', '1W', '1M', '1Y']} value={range} onChange={set} kind="under" />
      </div>
      <button className="pricecard" onClick={open}>
        <div>
          <b>
            {marketName(m)} <small>{m.base}</small>
          </b>
          <strong>
            {price(q?.mark, m)} <State of={quote} />
          </strong>
          <span>
            <span className={tone(change.value, 'percent')}>{pct(change.value)}</span> {change.stock ? change.label + ' NY' : 'past day'}
          </span>
          <small>
            {m.kind === 'perp' ? 'Perpetual' : 'Spot'} · {m.quote}
          </small>
        </div>
        {series && series.length > 1 && <Spark points={series} fill marker />}
      </button>
    </>
  );
}

export function useLook() {
  const p = usePlug(),
    { go } = useShell(),
    [message, set] = useState(''),
    [busy, wait] = useState(false);
  async function look(address: string | null) {
    if (!p.look || busy) return;
    if (address != null && !/^0x[0-9a-f]{40}$/i.test(address)) {
      set('Enter a public address starting with 0x.');
      return;
    }
    wait(true);
    set('');
    try {
      const result = await p.look(address);
      if ('refused' in result) set(result.words);
      else go('desk', mostTraded(p));
    } catch {
      set('Check the public address and try again.');
    } finally {
      wait(false);
    }
  }
  return { look, message, busy };
}
function Shortcut({ keys }: { keys: string }) {
  const names: Record<string, string> = { mod: '⌘', alt: '⌥', shift: '⇧', enter: '↵' };
  return (
    <span className="hotkeys" aria-hidden>
      {keys.split('+').map((k) => (
        <kbd key={k}>{names[k] ?? k.toUpperCase()}</kbd>
      ))}
    </span>
  );
}
function Effect({ draft }: { draft: Draft }) {
  const p = usePlug(),
    s = useFeed(p.account),
    { market } = useShell(),
    q = useQuote(('market' in draft && draft.market) || market);
  if (s.is !== 'known' || q.is !== 'known') return <small className="warn">Waiting for prices and balances.</small>;
  const v = p.preview(asMeant(draft)),
    problem = v.problems.find((x) => x.weight === 'stops') ?? v.problems[0],
    stop = stopOf(v),
    ahead = aheadAt(v, 'stop') !== null,
    since = sinceAt(v, 'stop');
  return (
    <div className="effect" data-open>
      {v.size && 'market' in draft && draft.market && (
        <Pair name="Size">
          {units(v.size)} {base(draft.market)}
        </Pair>
      )}
      {stop.makes != null && (
        <Pair
          name={
            stop.at
              ? ahead
                ? STOP_SAYS.ahead('stop', price(stop.at))
                : STOP_SAYS.at(price(stop.at))
              : `At the stop, ${ahead ? 'from now ' : ''}about`
          }
        >
          <span className={tone(stop.makes)}>{makes(stop.makes)}</span>
        </Pair>
      )}
      {since && (
        <Pair name={STOP_SAYS.since}>
          <span className={tone(since)}>{makes(since)}</span>
        </Pair>
      )}
      {stop.near && (
        <Pair name={STOP_SAYS.opened(price(v.price))}>
          <span className={tone(stop.near)}>{makes(stop.near)}</span>
        </Pair>
      )}
      {stop.reach && (
        <Pair name={STOP_SAYS.reach(price(stop.reach.price))}>
          <span className={tone(stop.reach.makes)}>{makes(stop.reach.makes)}</span>
        </Pair>
      )}
      {stop.whole && (
        <Pair name="Whole position">
          <span className={tone(stop.whole)}>{makes(stop.whole)}</span>
        </Pair>
      )}
      {v.fee != null && <Pair name="Fee">{costs(v.fee)}</Pair>}
      <Pair name="Available after">{cash(v.after.free)}</Pair>
      {problem && <span className="warn">{dollars(problem.words)}</span>}
    </div>
  );
}
function Ask({ box }: { box: Box }) {
  const a = box.state.ask;
  if (!a) return null;
  // Steps are counted, what goes with it isn't.
  const Lines = a.ask.grave ? 'ol' : 'ul';
  return (
    <div className="commandAsk">
      <b>{dollars(a.ask.title)}</b>
      {a.ask.note && <p className={a.ask.grave ? 'grave' : ''}>{dollars(a.ask.note.split('\n')[0]!)}</p>}
      {a.ask.note?.includes('\n') && (
        <Lines>
          {a.ask.note
            .split('\n')
            .slice(1)
            .map((x) => (
              <li key={x}>{dollars(x)}</li>
            ))}
        </Lines>
      )}
      {a.ask.fields.map((f, i) => (
        <div key={f.id}>
          <label className="field">
            {f.label}
            <input {...box.askField(f, i)} />
          </label>
          {a.wrong?.field === f.id && (
            <p className="warn" role="alert">
              {dollars(a.wrong.words)}
            </p>
          )}
        </div>
      ))}
      <div className="spread">
        <button onClick={() => box.command.back()}>
          Back <kbd>Esc</kbd>
        </button>
        <span role="status">{box.state.hint}</span>
        <button className="minor" aria-disabled={box.state.working || undefined} onClick={() => box.command.submit()}>
          {a.ask.go ?? 'Continue'} <Shortcut keys={a.ask.grave ? 'mod+enter' : 'enter'} />
        </button>
      </div>
    </div>
  );
}
function List({ box, pasted }: { box: Box; pasted: { current: boolean } }) {
  const p = usePlug(),
    s = box.state,
    c = box.command,
    preview = usePreviewMarket();
  const line = s.rows.find((r) => r.thing.is === 'line')?.thing;
  const match = s.rows.find(
    (r) =>
      r.thing.is === 'market' &&
      [r.thing.market.id, r.thing.market.base, r.thing.market.name].some((n) => n?.toLowerCase() === s.text.trim().toLowerCase()),
  )?.thing;
  const first = s.rows[s.at],
    waits = s.rows.find((r) => r.wait)?.wait;
  let i = -1;
  return (
    <>
      <div className="inksearch">
        <Icon name="search" size={18} />
        <input
          {...box.field}
          onPaste={(e) => {
            // Preserve competing prices and targets for the reader. Collapsing
            // an idea to its first price could silently choose the wrong order.
            pasted.current = true;
            const el = e.currentTarget,
              from = el.selectionStart ?? 0,
              to = el.selectionEnd ?? from;
            const raw = e.clipboardData.getData('text');
            e.preventDefault();
            const whole = from === 0 && to === el.value.length;
            const next = el.value.slice(0, from) + (whole ? raw.trim() : raw).replace(/[\r\n]+/g, ' ') + el.value.slice(to);
            if (next === el.value) c.type('');
            c.type(next);
          }}
          onDropCapture={() => {
            pasted.current = true;
          }}
          onChange={(e) => {
            if (!e.target.value) pasted.current = false;
            box.field.onChange(e);
          }}
          placeholder="Search, trade or paste a public address"
        />
        {s.ghost && (
          <button tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={() => c.take()}>
            {s.ghost}
            <kbd>Tab</kbd>
          </button>
        )}
        <button onClick={box.close} aria-label="Close search">
          <kbd>Esc</kbd>
        </button>
      </div>
      <div className="scroll inkbody" {...box.list}>
        {waits && <WaitCard look={waits} />}
        {!preview && match?.is === 'market' && (
          <PriceCard key={match.market.id} m={match.market} open={() => c.run(s.rows.find((r) => r.thing === match))} />
        )}
        {s.groups.map((g, n) => (
          <div key={g.title + n} role="group" aria-label={g.title}>
            <div className="inkline">{g.title}</div>
            {g.rows.map((r) => (
              <RowView key={r.id} row={r} plug={p} props={box.row(r, ++i)} />
            ))}
          </div>
        ))}
        {!s.rows.length && (
          <div className="pending">{s.loading ? 'Searching…' : <button onClick={() => c.type('')}>No matches · Clear search</button>}</div>
        )}
      </div>
      {line?.is === 'line' && line.said.draft && <Effect draft={line.said.draft} />}
      <div className="commandFoot">
        <img src={mark} alt="" width={16} />
        <span key={s.refused} role="status">
          {dollars(s.hint ?? s.missing[0] ?? (p.mode === 'watching' ? 'View only' : ''))}
        </span>
        {[...s.acts.slice(0, 2), ...s.acts.slice(2).filter((a) => a.id === 'save' && !!s.text)].map((a) => (
          <button
            type="button"
            key={a.id}
            tabIndex={-1}
            aria-disabled={!!a.off}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => c.run(first, a.id)}
          >
            {a.title}
            {a.key && <Shortcut keys={a.key} />}
          </button>
        ))}
        {!!s.acts.length && (
          <button type="button" aria-expanded={!!s.menu} tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={() => c.toggle()}>
            Actions
            <Shortcut keys="mod+k" />
          </button>
        )}
      </div>
      {s.menu && (
        <div className="inkmenu">
          <div {...box.menuList}>
            {s.menu.acts.map((a, index) => (
              <div className={'k-act ' + (a.danger ? 'dangerAction' : '')} key={a.id} title={a.off} {...box.act(index)}>
                <span>{a.title}</span>
                {a.key && <Shortcut keys={a.key} />}
              </div>
            ))}
            {!s.menu.acts.length && <small>No matching actions</small>}
          </div>
          <input {...box.menuField} placeholder="Search actions" />
        </div>
      )}
    </>
  );
}
/** Opens ⌘K and does the last thing again; money goes to its review. */
export const AGAIN = '\u0000again';
/** Keep the command history and undo for this account. A paste belongs to
 * the complete command until it is cleared, including on reopening. */
export function useDeskReader() {
  const p = usePlug(),
    pasted = useRef(false);
  return useMemo(() => {
    const reader: Plug = Object.create(p);
    reader.say = (line, here, how) => (pasted.current ? p.say(line, null, { pasted: true }) : p.say(line, here, how));
    return { reader, pasted };
  }, [p]);
}
/** The rooms beside the desk, with the words that lead to them. */
const ROOMS = [
  ['home', 'Home', 'everything total worth'],
  ['markets', 'Markets', 'prices coins shares'],
  ['money', 'Money', 'deposit withdraw send wallet tax statement'],
  ['activity', 'Activity', 'history trades orders results journal pnl what happened'],
  ['account', 'Account', 'security devices password notices notifications settings profile'],
] as const;
export function Commands({ initial, reader, pasted }: { initial: string } & ReturnType<typeof useDeskReader>) {
  const shell = useShell(),
    { market, popup, go, out, review } = shell,
    p = usePlug();
  const { store, hand } = useBench(),
    now = useDesk(),
    countCharts = useCharts();
  const says = useDeskWords();
  const places: Place[] = useMemo(() => {
    const list: Place[] = [
      { id: 'watchlist', title: 'Watchlist', kind: 'room', go: () => popup('watch') },
      { id: 'keys', title: 'Shortcuts', kind: 'help', also: 'shortcuts keyboard', go: () => popup('keys') },
      { id: 'settings', title: 'Desk settings', kind: 'setting', go: () => popup('settings') },
      { id: 'book', title: 'Order book and trades', kind: 'room', go: () => popup('flow') },
      {
        id: 'desks',
        title: 'Desks',
        kind: 'setting',
        also: 'layouts workspace set-ups arrange boxes',
        go: () => {
          popup(null);
          setTimeout(() => document.querySelector<HTMLElement>('[data-desks]')?.click());
        },
      },
      {
        id: 'save-desk',
        title: 'Save as',
        kind: 'setting',
        also: 'new desk layout workspace name keep',
        go: () => {
          popup(null);
          setTimeout(() => saveAs(document));
        },
      },
      { id: 'equity', title: 'Trading account', also: 'equity balance', kind: 'room', go: () => popup('account') },
      {
        id: 'walk',
        title: 'Can I walk away?',
        kind: 'help',
        also: 'leave leaving go going to sleep bed the night overnight away from my desk out',
        go: () => popup('risk'),
      },
      { id: 'risk', title: 'What can hurt me?', kind: 'help', also: 'risk liquidation', go: () => popup('risk') },
    ];
    if (pageSize.read() !== null)
      for (const [id, title, by] of [
        ['bigger', 'Bigger', 1],
        ['smaller', 'Smaller', -1],
        ['first-size', 'First size', 0],
      ] as const)
        list.push({
          id,
          title,
          kind: 'setting',
          also: 'size of the desk zoom scale letters text larger ' + id,
          now: () => Math.round((pageSize.read() ?? 1) * 100) + '%',
          stays: true,
          go: () => pageSize.step(by),
        });
    // The engine's own account room says it itself, once it is there.
    if (out && !p.person) list.push({ id: 'sign-out', title: 'Sign out', kind: 'setting', also: 'log out logout log off leave', go: out });
    for (const part of parts)
      list.push({
        id: 'add-' + part.kind,
        title: 'Add ' + part.name,
        kind: 'setting',
        also: 'add box panel ' + part.kind,
        go: () => hand.go(store.add(part.kind, part.kind === 'chart' ? { link: 0 } : {}), true),
      });
    for (const desk of now.desks.all)
      list.push({
        id: 'desk-' + desk.id,
        title: 'Open ' + desk.name,
        kind: 'setting',
        also: 'desk layout workspace ' + desk.name,
        go: () => store.open(desk.id),
      });
    for (const n of COUNTS)
      list.push({
        id: 'charts-' + n,
        title: n + (n === 1 ? ' chart' : ' charts'),
        kind: 'setting',
        also: 'chart count layout split',
        go: () => countCharts(n),
      });
    // An indicator goes on the first chart, as from the chart's own list. The same words take it off again.
    const front = charts(now.desk)[0],
      set: ChartChoice | null = front
        ? { ...chartPart.first, ...(now.desk.boxes[front]!.chosen as Partial<ChartChoice> | undefined) }
        : null;
    if (front && set)
      for (const s of STUDIES) {
        const on = set.studies.some((u) => u.id === s.id),
          studies = on
            ? set.studies.filter((u) => u.id !== s.id)
            : [...set.studies, { key: s.id + Date.now().toString(36), id: s.id, p: s.inputs.map((i) => i.first) }];
        list.push({
          id: 'study-' + s.id,
          title: (on ? 'Take off ' : 'Add ') + s.name + (s.short === s.name ? '' : ' · ' + s.short),
          kind: 'setting',
          also: 'indicator chart study ' + s.short + ' ' + (s.also ?? ''),
          go: () => store.set1(front, { chosen: { ...set, studies } }, s.name + (on ? ' taken off' : ' added')),
        });
      }
    if (now.undo) list.push({ id: 'undo-layout', title: 'Undo layout change', kind: 'setting', now: () => now.undo!, go: store.undo });
    if (now.redo) list.push({ id: 'redo-layout', title: 'Redo layout change', kind: 'setting', now: () => now.redo!, go: store.redo });
    if (shell.connected) for (const [room, title, also] of ROOMS) list.push({ id: room, title, also, kind: 'room', go: () => go(room) });
    list.push(feesPlace((it) => shell.tell(it.words)));
    return list;
  }, [shell, popup, go, out, p.person, store, hand, now.desks.all, now.desk, now.undo, now.redo, countCharts]);
  const box = useCommand(reader, {
    here: () => market,
    open: (id) => go('desk', id),
    places,
    says,
    review,
    told: shell.tell,
    visit: (to) => go(to.room, to.market, to.part),
  });
  const { command, state } = box;
  useLayoutEffect(() => {
    if (initial === AGAIN) {
      command.open();
      command.repeat();
    } else command.open(initial);
    if (!command.read().text) pasted.current = false;
  }, [initial, command, pasted]);
  // Before the next key: who presses Esc and ⌘K quickly gets a new window, not a closing one.
  useLayoutEffect(() => {
    if (!state.open && !command.read().open) popup(null);
  }, [state.open, command, popup]);
  const item = state.rows[state.at]?.thing;
  const preview =
    item && ['market', 'position', 'order', 'trade', 'danger'].includes(item.is) && 'market' in item ? item.market : undefined;
  if (!state.open) return null;
  return (
    <Window title="Search" kind="ink" close={box.close}>
      {state.step === 'list' && <ChartPreview market={preview ?? undefined} />}
      <div
        {...box.window}
        className="cmdPanel"
        onKeyDownCapture={(e) => {
          if (e.key === 'Escape' && !e.nativeEvent.isComposing && state.step === 'list' && preview && !state.menu) {
            e.preventDefault();
            e.stopPropagation();
            box.close();
          }
        }}
      >
        {state.step === 'list' ? <List box={box} pasted={pasted} /> : <Ask box={box} />}
      </div>
    </Window>
  );
}
