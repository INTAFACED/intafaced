import type { SearchSelection } from '../../base/desk-entry.ts';
import { CHECKLIST, CHECKLIST_ALSO, CHECKLIST_CALLED } from '../../base/checklist.ts';
import { dayOf } from '../../base/day';
import { DaySpan } from '../../base/day-words';
import { runDeskLinePress } from './one-line.tsx';
import { inOurWords } from '../../base/command/our-words.ts';
import { asOffered, heard } from '../../base/command/heard.ts';
import { suggestionFor } from '../../base/command/suggestion.ts';
import { STOP_ENTRY } from '../../base/command/typed.ts';
import { dollars, shownOpenSums } from '../../base/dollars.ts';
import { aheadAt, sinceAt, STOP_SAYS, reviewStop } from '../../base/exits.ts';
import { draftExitSide, stopNoun } from '../../base/stop-words.ts';
import { NOT_YET } from '../../base/known.ts';
import { veil } from '../../base/veil.ts';
import { wanted } from '../../base/wanted.ts';
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { Market, Step, Draft } from '../../plug';
import { type Box, type Place, type VoiceHook, useCommand, useVoice } from '../../base/command';
import { labPlaces } from '../../base/lab-places.ts';
import { askedBy, handAsked, payMeant } from '../pay/meant.ts';
import { placesNextDoor } from '../../base/next-door.ts';
import { tradingViewSaid } from '../../base/tradingview.ts';
import { FIRST, RECORDED_ALSO, RECORDED_TITLE, recordedOn, takeOver } from '../../base/recorded.ts';
import { REPLAY_ALSO, REPLAY_THEIRS, REPLAY_TITLE } from '../../base/replay-of.ts';
import { toOwnTrades } from '../replay/own-trades';
import { pageSize } from '../../base/size';
import {
  base,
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
  useStored,
  val,
} from './core';
import { asMeant } from './parts/plan';
import { Answer, Near, type Takes } from './Answer';
import { chartOf, deskWish, type DeskWays, type Wishes } from './wishes';
import { arrives, usePays } from '../rooms/payday/win-row.tsx';
import { asksNext } from '../glass/stage-ask.ts';
import { Picture, type Ink } from '../safe/picture.tsx';
import { ChartPreview, usePreviewMarket } from './ChartPreview';
import { Window } from './look';
import type { searchChart } from './chart-focus';
import { marketOf, parts, useBench, useDesk } from './boxes/Boxes';
import { saveAs } from './boxes/keys';
import { useCharts } from './boxes/DeskBar';
import { charts, COUNTS } from './boxes/desks';
import { useScanWatch } from './parts/scan-watch';
import type { WatchSession } from './parts/watch-session';
import { researchPlaces, watchAction } from './parts/research-commands';
import { scanCharts } from './parts/scan-matches';
import { scanPlaces, showScan, useScans, type Scan } from './parts/scans';
import { type ChartChoice, chartPart, Spark, useBars } from './chart';
import { STUDIES } from './chart/own-studies';
import { RowView } from './CommandRow';
import { isOn, ownIn, pressed, setsOf } from './chart/chart-sets';
import { useBeside, useDeskWords } from './boxes/words';
import { WaitCard } from './waits/cards';
import { asksToLeave } from '../../base/leave-words.ts';
import mark from './mark.svg';
import { cap } from '../../base/keys.ts';

function PriceCard({ m, open }: { m: Market; open: () => void }) {
  const quote = useQuote(m.id),
    q = val(quote),
    { move, closed } = dayOf(q);
  const [range, set] = useState('1D');
  const [s] = useBars(m.id, ({ '1D': '1h', '1W': '4h', '1M': '1d', '1Y': '1w' } as Record<string, Step>)[range]!);
  const series = val(s)?.slice(-({ '1D': 25, '1W': 43, '1M': 31, '1Y': 53 } as Record<string, number>)[range]!);
  return (
    <>
      <div className="spread inkline">
        Price <State of={s} />
        {/* Only these four fixed periods are public. Otherwise the veil reads 1W as one unit of W. */}
        <span data-open>
          <Tabs items={['1D', '1W', '1M', '1Y']} value={range} onChange={set} kind="under" />
        </span>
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
            <span className={tone(move, 'percent')}>{pct(move)}</span> <DaySpan closed={closed} else="past day" />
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

import { Affords } from '../columns/afford.tsx';
import { firstSays, payFrom } from '../columns/can-pay.ts';
import { firstStep } from '../columns/money-asked.ts';
import { AGAIN, useDeskReader, useLook } from './look-up';
import { useOneClick } from './one-click-on';
import './commands.css';
export { AGAIN, useDeskReader, useLook };
function Shortcut({ keys }: { keys: string }) {
  return (
    <span className="hotkeys" aria-hidden>
      {keys.split('+').map((k) => (
        <kbd key={k}>{cap(k)}</kbd>
      ))}
    </span>
  );
}
function Effect({ draft }: { draft: Draft }) {
  const p = usePlug(),
    s = useFeed(p.account),
    who = useFeed(p.who),
    positions = useFeed(p.positions),
    { market } = useShell(),
    draftMarket = ('market' in draft && draft.market) || market,
    q = useQuote(draftMarket);
  // Nobody is signed in, so no balance will come. The foot says what to do.
  if (s.is !== 'known' && who.is === 'known' && who.value.as !== 'person') return null;
  if (s.is !== 'known' || q.is !== 'known') return <small className="warn">Waiting for prices and balances.</small>;
  const v = p.preview(asMeant(draft)),
    problem = v.problems.find((x) => x.weight === 'stops') ?? v.problems[0],
    stop = reviewStop(draft, v),
    ahead = aheadAt(v, 'stop') !== null,
    since = sinceAt(v, 'stop'),
    openPos = val(positions)?.find((pos) => pos.market === draftMarket),
    draftSide = draftExitSide(draft, openPos?.side);
  return (
    <div className="effect">
      {v.size && 'market' in draft && draft.market && (
        <Pair name="Size">
          <span data-own>{units(v.size)}</span> {base(draft.market)}
        </Pair>
      )}
      {stop.makes != null && (
        <Pair
          name={
            stop.at
              ? ahead
                ? STOP_SAYS.ahead('stop', price(stop.at), draftSide)
                : STOP_SAYS.at(price(stop.at), draftSide)
              : `At the ${draftSide ? stopNoun(draftSide) : 'stop loss'}, ${ahead ? 'from now ' : ''}about`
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
      {stop.other && (
        <Pair name={stop.other.label(price(stop.other.price))}>
          <span className={tone(stop.other.makes)}>{makes(stop.other.makes)}</span>
        </Pair>
      )}
      {stop.reach && (
        <Pair name={STOP_SAYS.reach(stop.reach, price(stop.reach.price), draftSide)}>
          <span className={tone(stop.reach.makes)}>{makes(stop.reach.makes)}</span>
        </Pair>
      )}
      {stop.whole && (
        <Pair name="Whole position">
          <span className={tone(stop.whole)}>{makes(stop.whole)}</span>
        </Pair>
      )}
      {v.fee != null && <Pair name="Fee">{costs(v.fee)}</Pair>}
      <Pair name="Available after">{cash(shownOpenSums(v).freeAfter)}</Pair>
      {problem && <span className="warn">{dollars(problem.words)}</span>}
      {/* What they can allow right here is no reason to keep from them whether they can afford it. */}
      {v.problems.some((x) => !x.next) ? null : <Affords plug={p} draft={asMeant(draft)} v={v} className="afford" />}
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
/** The figures of an answer in the desk's own writing. */
function useInk(): Ink {
  const markets = val(useFeed(usePlug().markets));
  return useMemo(() => {
    const by = new Map(markets?.map((m) => [m.id, m]));
    return { cash, price: (id, of) => price(of, by.get(id)), far: (of) => pct(of, 1, false) };
  }, [markets]);
}
function List({ box, pasted, voice, selected }: { box: Box; pasted: { current: boolean }; voice: VoiceHook; selected?: Market }) {
  const p = usePlug(),
    s = box.state,
    c = box.command,
    preview = usePreviewMarket(),
    hidden = useSyncExternalStore(veil.watch, veil.on),
    /** The question in the empty line: it can be asked as it stands there. */ asks = s.text ? null : suggestionFor(p);
  const voiceStatus =
    voice.state.status === 'listening' ? 'Your voice stays on this computer. Nothing is sent by speaking.' : voice.state.notice;
  const line = s.rows.find((r) => r.thing.is === 'line')?.thing;
  // Spot and perpetual can share the exact same name. Follow the highlight even while the chart waits or has no host.
  const query = s.text.trim().toLowerCase();
  const match = s.rows.find(
    (r) =>
      r.thing.is === 'market' &&
      (!selected || r.thing.market.id === selected.id) &&
      [r.thing.market.id, r.thing.market.base, r.thing.market.name].some((n) => n?.toLowerCase() === query),
  );
  const first = s.rows[s.at],
    waits = s.rows.find((r) => r.wait)?.wait,
    /** An answer has the panel to itself. Whatever else the words could mean comes with the next key or the arrow down. */
    alone =
      first &&
      s.at === 0 &&
      (first.id === 'question' || first.picture || (first.id === 'answer' && /^\s*(what )?if\b/i.test(inOurWords(heard(s.text)))))
        ? first
        : null,
    ink = useInk(),
    /** Where nothing comes after the answer, the arrows go from trade to trade in its picture. */
    walks = alone && s.rows.length === 1 && !s.menu ? (alone.picture?.rows.length ?? 0) : 0,
    /** Where the answer is two buttons instead of rows, Enter reaches them from here. */
    takes = useRef<Takes>(null),
    [walk, setWalk] = useState<{ text: string; at: number } | null>(null),
    walked = walks && walk?.text === s.text && walk.at < walks ? walk.at : null;
  const { text } = s,
    near = useCallback(() => c.near(text), [c, text]),
    /** Only pages of the manual fit: what the desk can answer itself stands above them. */
    pages = s.rows.length > 0 && s.rows.every((r) => r.id.startsWith('place:manual-'));
  let i = -1;
  return (
    <>
      <div className="inksearch">
        <Icon name="search" size={18} />
        <input
          {...box.field}
          onPaste={(e) => {
            if (voice.state.status === 'listening' || voice.state.status === 'checking') voice.abort();
            voice.clearNotice();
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
            if (voice.state.status === 'listening' || voice.state.status === 'checking') voice.abort();
            pasted.current = true;
          }}
          onChange={(e) => {
            if (voice.state.status === 'listening' || voice.state.status === 'checking') voice.abort();
            voice.clearNotice();
            if (!e.target.value) pasted.current = false;
            box.field.onChange(e);
          }}
          placeholder={asks ?? 'Search, trade or say what to do'}
          onKeyDown={(e) => {
            if (walks && (e.key === 'ArrowDown' || e.key === 'ArrowUp') && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
              e.preventDefault();
              e.stopPropagation();
              const at = e.key === 'ArrowDown' ? (walked ?? -1) + 1 : (walked ?? walks) - 1;
              setWalk(at < 0 || at >= walks ? null : { text: s.text, at });
              return;
            }
            if (e.key === 'Enter' && takes.current && !s.rows.length && !e.shiftKey && !e.altKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              e.stopPropagation();
              // The field may be a letter ahead of the answer that stands there.
              if (!e.repeat && e.currentTarget.value === s.text) takes.current.take(e.metaKey || e.ctrlKey);
              return;
            }
            if (!asks || e.key !== 'Tab' || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
            e.preventDefault();
            e.stopPropagation();
            c.type(asOffered(asks));
          }}
        />
        {s.ghost && (
          <button
            tabIndex={-1}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              voice.abort();
              c.take();
            }}
          >
            {/* what it offers as a day limit is a round part of the account */}
            {s.rows.some((r) => r.id === 'limit') ? <span data-own>{s.ghost}</span> : s.ghost}
            <kbd>Tab</kbd>
          </button>
        )}
        {asks && (
          <button
            tabIndex={-1}
            aria-label={`Ask: ${asks}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              voice.abort();
              c.type(asOffered(asks));
            }}
          >
            Ask
            <kbd>Tab</kbd>
          </button>
        )}
        {voice.supported && (
          <div className="voiceBar">
            {voice.multiLang && (
              <button
                type="button"
                className="voiceLang"
                aria-label={`Speech language: ${voice.state.lang === 'de-DE' ? 'German' : 'English'}. Switch language`}
                title={voice.state.lang === 'de-DE' ? 'Switch voice to English' : 'Switch voice to German'}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => voice.setLang(voice.state.lang === 'de-DE' ? 'en-US' : 'de-DE')}
              >
                {voice.state.lang === 'de-DE' ? 'DE' : 'EN'}
              </button>
            )}
            <button
              type="button"
              className={'voiceBtn' + (voice.state.status === 'listening' ? ' listening' : '')}
              aria-label="Speak a trade (on-device)"
              aria-pressed={voice.state.status === 'listening'}
              aria-busy={voice.state.status === 'downloading' || undefined}
              title={voice.state.status === 'listening' ? 'Stop listening' : 'Speak a trade (on-device)'}
              onMouseDown={(e) => e.preventDefault()}
              onClick={voice.toggle}
            >
              <Icon name="mic" size={16} />
              {voice.state.status === 'listening' && <span>Listening</span>}
              {voice.state.status === 'downloading' && <span>Loading…</span>}
            </button>
          </div>
        )}
        <button onClick={box.close} aria-label="Close search">
          <kbd>Esc</kbd>
        </button>
      </div>
      <div className="scroll inkbody" {...box.list}>
        {waits && <WaitCard look={waits} held={first?.id === STOP_ENTRY} />}
        {match?.thing.is === 'market' && (!preview || preview.id === match.thing.market.id) && (
          <PriceCard
            key={match.thing.market.id}
            m={match.thing.market}
            open={() => {
              voice.abort();
              c.run(match);
            }}
          />
        )}
        {pages && !s.loading && (
          <Near.Provider value={null}>
            <Answer text={heard(s.text)} clear={() => c.type('')} />
          </Near.Provider>
        )}
        {alone ? (
          <div className="inkAnswer" id={box.row(alone, 0).id} role="option" aria-selected="true" aria-live="polite">
            <b data-tone={alone.tone}>{alone.exact ? alone.title : dollars(alone.title)}</b>
            {alone.note ? <span className="inkWhy">{dollars(alone.note)}</span> : null}
            {alone.picture ? (
              <Picture
                of={alone.picture}
                ink={ink}
                act={alone.acts?.[0]?.title ?? null}
                walked={walked}
                press={() => {
                  voice.abort();
                  c.run(alone);
                }}
              />
            ) : null}
          </div>
        ) : (
          s.groups.map((g, n) => (
            <div key={g.title + n} role="group" aria-label={g.title}>
              <div className="inkline">{g.title}</div>
              {g.rows.map((r) => {
                const rowProps = box.row(r, ++i);
                return (
                  <RowView
                    key={r.id}
                    row={r}
                    plug={p}
                    onSoundAlike={(altLine) => {
                      if (voice.state.status === 'listening') voice.abort();
                      c.type(altLine);
                    }}
                    props={{
                      ...rowProps,
                      onClick: () => {
                        if (voice.state.status === 'listening') voice.abort();
                        rowProps.onClick();
                      },
                    }}
                  />
                );
              })}
            </div>
          ))
        )}
        {!s.rows.length &&
          (s.loading && !asksNext(heard(s.text)) ? (
            <div className="pending">Searching…</div>
          ) : (
            <Near.Provider value={near}>
              <Answer text={heard(s.text)} clear={() => c.type('')} takes={takes} />
            </Near.Provider>
          ))}
      </div>
      {line?.is === 'line' && line.said.draft && <Effect draft={line.said.draft} />}
      {voice.state.status === 'confirm-download' && voice.state.downloadPrompt && (
        <div className="voiceAsk" role="region" aria-label="On-device voice download">
          <span>{voice.state.downloadPrompt.text}</span>
          <span className="voiceAskActs">
            <button type="button" className="voiceAskGo" onMouseDown={(e) => e.preventDefault()} onClick={() => voice.confirmDownload()}>
              {voice.state.downloadPrompt.failed ? 'Try again' : 'Download'}
            </button>
            <button type="button" className="voiceAskNo" onMouseDown={(e) => e.preventDefault()} onClick={() => voice.dismissDownload()}>
              Not now
            </button>
          </span>
        </div>
      )}
      <div className="commandFoot">
        <img src={mark} alt="" width={16} />
        <span key={s.refused} role="status">
          {dollars(s.hint ?? voiceStatus ?? s.missing[0] ?? (p.mode === 'watching' ? 'View only' : ''))}
        </span>
        {alone && s.rows.length > 1 && (
          <button
            type="button"
            tabIndex={-1}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              voice.abort();
              c.choose(1);
            }}
          >
            {s.rows.length - 1} more <kbd aria-hidden>↓</kbd>
          </button>
        )}
        {[...s.acts.slice(0, 2), ...s.acts.slice(2).filter((a) => a.id === 'save' && !!s.text)].map((a) => (
          <button
            type="button"
            key={a.id}
            tabIndex={-1}
            aria-disabled={!!a.off}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              voice.abort();
              c.run(first, a.id);
            }}
          >
            {a.title}
            {a.key && <Shortcut keys={a.key} />}
          </button>
        ))}
        {!!s.acts.length && first?.id !== 'question' && (
          <button
            type="button"
            aria-expanded={!!s.menu}
            tabIndex={-1}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              voice.abort();
              c.toggle();
            }}
          >
            Actions
            <Shortcut keys="mod+k" />
          </button>
        )}
      </div>
      {s.menu && (
        <div className="inkmenu">
          {/* An answer is its own title, "523.11 AI", so a screen reader doesn't say it here while amounts are hidden. */}
          <div {...box.menuList} {...(hidden && first?.id === 'answer' ? { 'aria-label': 'Actions' } : {})}>
            {s.menu.acts.map((a, index) => {
              const actProps = box.act(index);
              return (
                <div
                  className={'k-act ' + (a.danger ? 'dangerAction' : '')}
                  key={a.id}
                  title={a.off}
                  {...actProps}
                  onClick={() => {
                    voice.abort();
                    actProps.onClick();
                  }}
                >
                  <span>{a.title}</span>
                  {a.key && <Shortcut keys={a.key} />}
                </div>
              );
            })}
            {!s.menu.acts.length && <small>No matching actions</small>}
          </div>
          <input {...box.menuField} placeholder="Search actions" />
        </div>
      )}
    </>
  );
}
const NO_SETS: readonly unknown[] = [];
/** The rooms beside the desk, with the words that lead to them. */
const ROOMS = [
  ['home', 'Home', ['portfolio', 'start', 'overview', 'dashboard'], 'everything total worth'],
  ['markets', 'Markets', ['prices'], 'coins shares'],
  ['money', 'Money', ['wallet', 'deposit'], 'withdraw send taxes statement bills rent safe savings set aside'],
  ['activity', 'Activity', ['profit'], 'history trades orders results journal pnl loss what happened'],
  ['account', 'Account', ['profile'], 'security devices password notices notifications settings'],
] as const;
function ScanObserver({ alerts }: { alerts: WatchSession }) {
  const watch = useScanWatch(usePlug(), useShell().tell);
  useImperativeHandle(alerts.handle, () => watch, [watch]);
  return null;
}

export function Commands({
  initial,
  reader,
  pasted,
  opening,
  chart,
  alerts,
  dismiss,
}: {
  initial: string;
  chart?: ReturnType<typeof searchChart>;
  alerts?: WatchSession;
  /** The waiting field already opened the window. Route its Escape and outside press through this command. */
  dismiss?: { current: (() => void) | null };
  opening?: { current: { text: string; at: SearchSelection } | null };
} & ReturnType<typeof useDeskReader>) {
  const shell = useShell(),
    { market, popup, go, out, review } = shell,
    p = usePlug();
  const { store, hand } = useBench(),
    now = useDesk(),
    countCharts = useCharts(),
    saved = useScans(),
    { newest, refresh } = saved;
  const says = useDeskWords(),
    [sets, keepSets] = useStored<readonly unknown[]>('chart-sets', NO_SETS),
    { offered: clickOffered, on: clickOn } = useOneClick(),
    lists = !!p.kept && p.mode !== 'watching',
    beside = useBeside(),
    pays = usePays(p),
    [win] = (val(useFeed(p.money?.trades ?? p.trades ?? NOT_YET)) ?? [])
      .slice(0, 50)
      .flatMap((t) => pays({ is: 'closed', net: t.result, closedAt: t.closedAt }) ?? []),
    payOut = win?.out,
    paySays = win && `${arrives(win)}. ${win.words}`;
  const places: Place[] = useMemo(() => {
    const list: Place[] = [
      // The newest win that still pays something, through the same review as its button. Without one the box names the rooms that pay.
      ...(payOut
        ? [
            {
              id: 'pay-myself',
              title: 'Pay myself',
              kind: 'room' as const,
              whole: ['pay me', 'pay myself from my last win', 'pay myself from my last trade'],
              also: 'win payout rent spending',
              now: () => paySays!,
              go: () => go('money', undefined, `safe:spending:${payOut}`),
            },
          ]
        : []),
      { id: 'watchlist', title: 'Watchlist', kind: 'room', go: () => popup('watch') },
      { id: 'keys', title: 'Shortcuts', kind: 'help', also: 'shortcuts keyboard', go: () => popup('keys') },
      { id: 'settings', title: 'Desk settings', kind: 'setting', go: () => popup('settings') },
      ...(clickOffered
        ? [
            {
              id: 'one-click',
              title: 'One-click trading',
              kind: 'setting' as const,
              called: [
                'one click',
                'one-click',
                'one click trading',
                '1-click',
                '1 click',
                'one click orders',
                'instant orders',
                'fast orders',
                'no confirm',
                'no confirmation',
                'without confirmation',
                'skip confirmation',
                'skip review',
                'no review',
                'turn off confirmation',
                'sin confirmar',
                'sin confirmación',
                'sin revisión',
                'un clic',
                'trading con un clic',
              ],
              also: 'one press instant limit market order without review confirm perpetuals',
              now: () => (clickOn ? 'On' : 'Off'),
              go: () => popup('oneClick'),
            },
          ]
        : []),
      ...(p.slippage
        ? [
            {
              id: 'slippage',
              title: 'Max slippage',
              kind: 'setting' as const,
              called: ['slippage', 'my slippage', 'slippage limit', 'worst price'],
              also: 'market order close largest limit percent',
              go: () => popup('slippage'),
            },
          ]
        : []),
      ...(lists
        ? [
            {
              id: 'checklist',
              title: CHECKLIST,
              kind: 'setting' as const,
              called: CHECKLIST_CALLED,
              also: CHECKLIST_ALSO,
              go: () => popup('checklist'),
            },
          ]
        : []),
      { id: 'book', title: 'Order book and trades', kind: 'room', go: () => popup('flow') },
      {
        id: 'add-panel',
        title: 'Add a panel',
        kind: 'setting',
        called: [
          'widget',
          'widgets',
          'panel',
          'panels',
          'add widget',
          'add a widget',
          'add panel',
          'add panels',
          'add widgets',
          'add box',
          'add a box',
        ],
        now: () => 'Choose from the Add menu',
        go: () => {
          popup(null);
          setTimeout(() => document.querySelector<HTMLElement>('[data-add]')?.click());
        },
      },
      {
        id: 'link-panels',
        title: 'Link panels',
        kind: 'help',
        called: ['link widgets', 'link boxes', 'link panel', 'link widget'],
        also: 'group groups together',
        now: () => 'Pick the same group number in each header menu',
        go: () =>
          shell.tell(
            'Open the … menu in each panel header. Choose the same group number to switch markets together. Group 1 follows the order.',
          ),
      },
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
      ...(p.real
        ? [
            {
              id: 'real',
              title: 'My real trades',
              called: [
                'real trades',
                'show me my real trades',
                'see my real trades',
                'open my real trades',
                'see my past trades',
                'show me my past trades',
                'my past trades',
                'past trades',
                'what did i really make',
                'import my trades',
                'connect my address',
              ],
              also: 'real trades past import history address what did i make',
              now: () => 'What a public address made and lost',
              kind: 'room' as const,
              go: () => popup('real'),
            },
          ]
        : []),
      { id: 'equity', title: 'Trading account', also: 'equity balance', kind: 'room', go: () => popup('account') },
      {
        id: 'walk',
        title: 'Can I walk away?',
        kind: 'help',
        // Only these words alone: "can I walk away" is a question, and its answer stands first.
        matches: asksToLeave,
        also: 'leave leaving go going to sleep bed the night overnight away from my desk out cancel orders set stops',
        go: () => popup('leave'),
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
    for (const desk of now.desks.all.filter((d) => !d.research))
      list.push({
        id: 'desk-' + desk.id,
        // One of ours is called "Open charts", and that already says it.
        title: desk.name.startsWith('Open ') ? desk.name : 'Open ' + desk.name,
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
    // Search took the keyboard. Keep the originating panel, even if another chart shows the same listing.
    const all = charts(now.desk),
      front = chart ? chart.id : all[0],
      panel = front && all.includes(front) ? now.desk.boxes[front] : undefined,
      listing = panel ? marketOf(panel, now, market) : market,
      set: ChartChoice | null =
        panel && (!chart || listing === chart.market)
          ? { ...chartPart.first, ...(panel.chosen as Partial<ChartChoice> | undefined) }
          : null;
    if (front && set) {
      const offer = (id: string, name: string, short: string, also: string, on: boolean, studies: ChartChoice['studies']): void => {
        list.push({
          id: 'study-' + id,
          title: (on ? 'Take off ' : 'Add ') + name + short,
          kind: 'setting',
          also: 'indicator chart study ' + also,
          now: () => listing + ' · Chart ' + (all.indexOf(front) + 1),
          go: () => {
            const latest = store.read();
            if (latest.setUp.id !== now.setUp.id || latest.desk.boxes[front] !== panel || marketOf(panel, latest, market) !== listing) {
              shell.tell('The chart changed. Choose it again.');
              return;
            }
            store.set1(front, { chosen: { ...set, studies } }, name + (on ? ' taken off' : ' added'));
          },
        });
      };
      for (const s of STUDIES) {
        const on = set.studies.some((u) => u.id === s.id);
        offer(
          s.id,
          s.name,
          s.short === s.name ? '' : ' · ' + s.short,
          s.short + ' ' + (s.also ?? ''),
          on,
          on
            ? set.studies.filter((u) => u.id !== s.id)
            : [...set.studies, { key: s.id + Date.now().toString(36), id: s.id, p: s.inputs.map((i) => i.first) }],
        );
      }
      for (const one of setsOf(sets)) {
        const own = ownIn(one);
        if (own) offer(one.id, one.name, '', 'your own formula ' + own.text, isOn(one, set.studies), pressed(one, set.studies));
      }
    }
    if (now.undo) list.push({ id: 'undo-layout', title: 'Undo layout change', kind: 'setting', now: () => now.undo!, go: store.undo });
    if (now.redo) list.push({ id: 'redo-layout', title: 'Redo layout change', kind: 'setting', now: () => now.redo!, go: store.redo });
    if (shell.connected)
      for (const [room, title, called, also] of ROOMS) list.push({ id: room, title, called, also, kind: 'room', go: () => go(room) });
    if (shell.connected && (p.replay || p.borrowed?.replays))
      list.push({
        id: 'replay',
        title: p.borrowed ? REPLAY_THEIRS : REPLAY_TITLE,
        also: REPLAY_ALSO,
        kind: 'room',
        go: () => go('replay'),
      });
    if (shell.connected && p.replay && recordedOn())
      list.push({
        id: 'recorded',
        title: RECORDED_TITLE,
        also: RECORDED_ALSO,
        kind: 'room',
        go: () => {
          popup(null);
          takeOver(FIRST);
        },
      });
    return list;
  }, [
    shell,
    popup,
    go,
    out,
    p.person,
    p.real,
    p.replay,
    p.borrowed,
    store,
    hand,
    sets,
    now,
    countCharts,
    chart,
    market,
    clickOn,
    clickOffered,
    p.slippage,
    lists,
    payOut,
    paySays,
  ]);
  useLayoutEffect(() => {
    if (alerts && !alerts.handle.current) alerts.mount(<ScanObserver alerts={alerts} />);
  }, [alerts]);
  const watch = alerts && {
    watching: (scan: Scan) => alerts.handle.current?.watching(scan) ?? false,
    toggle: (scan: Scan) => alerts.handle.current?.toggle(scan),
    away: () => alerts.handle.current?.away() ?? false,
  };
  const openScan = (scan: Scan) => {
    // It may come from another tab, and the scanner has to know it by its name.
    refresh();
    const id = showScan(store, scan);
    hand.go(id, true);
    // On the scan's own name, so that a screen reader says which one stands there now.
    if (id) requestAnimationFrame(() => hand.slots.get(id)?.querySelector<HTMLElement>('.scanFace')?.focus({ preventScroll: true }));
  };
  // Copied from a group's page a moment ago, and the desk opened with it.
  const brings = useEffectEvent(() => {
    const id = wanted('scan'),
      scan = id === null ? undefined : newest().find((one) => one.id === id);
    if (scan) openScan(scan);
  });
  useEffect(() => brings(), []);
  const wishes: Wishes = {
      store,
      chart: () => {
        const latest = store.read();
        return chartOf(store, chartPart.first, chart, (id) => marketOf(latest.desk.boxes[id]!, latest, market), market);
      },
      to: (id) => hand.go(id, true),
      done: () => popup(null),
      says,
      sets: { read: () => sets, keep: keepSets },
    },
    ways: DeskWays = {
      saveAs: (name) => setTimeout(() => saveAs(document, name)),
      desks: () => setTimeout(() => document.querySelector<HTMLElement>('[data-desks]')?.click()),
    };
  const box = useCommand(reader, {
    here: () => chart?.market ?? market,
    open: (id) => go('desk', id),
    // The scans and lab rooms are read at every key and once more at the press, so none of before is opened.
    places: () => [
      ...places,
      ...(shell.connected ? labPlaces(p, { here: () => chart?.market ?? market, visit: (to) => go(to.room, to.market, to.part) }) : []),
      ...(shell.connected ? placesNextDoor(p.nextDoor) : []),
      ...scanPlaces(
        newest,
        openScan,
        () => shell.tell('That scan isn’t there any more.'),
        (scan, note) => scanCharts(p, store, scan, note),
        watch ? (scan) => watchAction(scan, watch) : undefined,
      ),
      ...(watch ? researchPlaces(p, store, saved, watch, openScan) : []),
    ],
    says: (text) => {
      const address = /^0x[0-9a-f]{40}$/i.exec(text.trim())?.[0],
        { real } = p;
      if (address && real)
        return {
          id: 'real-of',
          title: 'What this address made and lost',
          kind: 'room',
          now: () => 'Every finished trade of it',
          go: () => {
            real.read(address);
            popup('real');
          },
        };
      return (
        tradingViewSaid(p, chart?.market ?? market, text, () => wishes.chart()?.set.step) ?? deskWish(text, wishes, ways) ?? says(text)
      );
    },
    pay: (text) => {
      const meant = payMeant(p, heard(text));
      return (
        meant && {
          id: 'pay-said',
          title: meant.title,
          kind: 'room',
          now: () => 'Opens the form. Nothing is sent yet',
          go: () => {
            handAsked(askedBy(meant.said));
            go('more', undefined, 'pay');
          },
        }
      );
    },
    beside,
    review,
    // The same rule as Home's Search and the forms: where a payment leaves from, and what comes first where that place has too little.
    before: (draft) => firstSays(p, draft),
    first: (draft) => firstStep(p, draft),
    pays: (asset) => payFrom(p, asset),
    prepareStop: (line) => runDeskLinePress(line, p, shell, val(p.positions.read()) ?? undefined),
    told: shell.tell,
    ...(p.mode !== 'watching' && !p.borrowed && { morning: (said, seen) => popup({ morning: { said, seen } }) }),
    visit: (to) => go(to.room, to.market, to.part),
    // Beside an account they borrowed, that one goes first: then the field for their own stands on Home again.
    own: p.copy
      ? () => toOwnTrades(p, () => go('home'), false)
      : p.look && (() => void p.look!(null).then(() => toOwnTrades(p, () => go('home'), false))),
  });
  const { command, state } = box;
  useImperativeHandle(dismiss, () => () => command.close(), [command]);
  const markets = val(useFeed(p.markets)) ?? [];
  const voice = useVoice({
    open: state.open && state.step === 'list',
    markets,
    onHear: (text, alts) => {
      pasted.current = false;
      command.say(text, alts);
    },
  });
  const clearVoiceNotice = voice.clearNotice;
  useEffect(() => {
    if (state.refused) clearVoiceNotice();
  }, [state.refused, clearVoiceNotice]);
  useLayoutEffect(() => {
    if (initial === AGAIN) {
      command.open();
      command.repeat();
    } else command.open(initial);
    if (!command.read().text) pasted.current = false;
  }, [initial, command, pasted]);
  // Only the opening handoff. Later edits belong entirely to the visible input.
  useLayoutEffect(() => {
    const saved = opening?.current,
      el = box.field.ref.current;
    if (!saved || !el || saved.text !== initial || el.value !== initial) return;
    el.setSelectionRange(...saved.at);
    opening.current = null;
  }, [opening, initial, state.open, state.text, box.field.ref]);
  // Before the next key: who presses Esc and ⌘K quickly gets a new window, not a closing one.
  useLayoutEffect(() => {
    if (!state.open && !command.read().open) popup(null);
  }, [state.open, command, popup]);
  const item = state.rows[state.at]?.thing;
  const preview =
    item && ['market', 'position', 'order', 'trade', 'danger'].includes(item.is) && 'market' in item ? item.market : undefined;
  if (!state.open) return null;
  const contents = (
    <>
      {state.step === 'list' && <ChartPreview market={preview ?? undefined} />}
      <div
        {...box.window}
        className="cmdPanel"
        onKeyDownCapture={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Escape') {
            if (voice.state.status === 'confirm-download') {
              e.preventDefault();
              e.stopPropagation();
              voice.dismissDownload();
              return;
            }
            if (voice.state.status === 'listening' || voice.state.status === 'checking') voice.abort();
          } else if (
            e.key === 'Enter' &&
            (voice.state.status === 'listening' || voice.state.status === 'checking') &&
            !(e.target instanceof HTMLButtonElement && e.target.closest('.voiceBar, .voiceAsk, .voiceAlt'))
          ) {
            voice.abort();
          }
          if (e.key === 'Escape' && state.step === 'list' && preview && !state.menu) {
            e.preventDefault();
            e.stopPropagation();
            box.close();
          }
        }}
      >
        {state.step === 'list' ? <List box={box} pasted={pasted} voice={voice} selected={preview ?? undefined} /> : <Ask box={box} />}
      </div>
    </>
  );
  return dismiss ? (
    contents
  ) : (
    <Window title="Search" kind="ink" close={box.close}>
      {contents}
    </Window>
  );
}
