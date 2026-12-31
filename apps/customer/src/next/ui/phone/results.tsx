/** What the closed trades came to, on the phone: how often they won, what one brings, and which setup or coin earns money. */
import { Fragment, useMemo, useState, type JSX } from 'react';
import { round } from '../../base/dec.ts';
import { NOT_YET } from '../../base/known.ts';
import { factorSaid, resultsNotes } from '../../base/results-said.ts';
import { stopNoun } from '../../base/stop-words.ts';
import { withSetups } from '../../base/trade-notes.ts';
import { closedIn, groupsOf, periodStart, tradeResults, withRisk, type GroupBy, type Period } from '../../base/trade-results.ts';
import { useLive } from '../../base/use-live.ts';
import { useNoted } from '../../base/use-note.ts';
import type { Dec, Trade } from '../../plug.ts';
import { groupedCents } from '../columns/cents.ts';
import { Face, Sign, cash, day, everyTrade, pct, tone, useKnown, usePlug } from '../columns/kit.tsx';
import { baseOf } from '../columns/trail.ts';
import { Lens } from '../glass/parts.tsx';
import { Fact } from './forms.tsx';
import { Line, Title, isShare } from './home.tsx';
import { Pane } from './pool.tsx';

const TIMES = [
  ['7d', '7 days'],
  ['30d', '30 days'],
  ['This year', 'This year'],
  ['All', 'All'],
] as const satisfies readonly (readonly [Period, string])[];
const BY = [
  ['Setup', 'Setup'],
  ['Market', 'Coin'],
] as const satisfies readonly (readonly [GroupBy, string])[];
/** "Long, by its auto-sell": which way, and what ended it where the exchange says so. */
const endedBy = ({ ended, side }: Trade): string =>
  (side === 'long' ? 'Long' : 'Short') +
  (ended === 'stop'
    ? `, by its ${stopNoun(side)}`
    : { 'by hand': ', by hand', target: ', at its target', liquidation: ', liquidated', unknown: '' }[ended]);
/** So many rows at once. The rest comes with one press. */
const ROWS = 4;
const Sum = ({ of }: { of: Dec | null }): JSX.Element => <span className={tone(of)}>{of === null ? '–' : cash(of, true)}</span>;

/** The trades one of the lines above stands for, the newest first. */
function Ended({ of }: { of: readonly Trade[] }): JSX.Element {
  const plug = usePlug(),
    [most, more] = useState(ROWS);
  return (
    <div className="ended">
      {of.slice(0, most).map((t) => (
        <Line
          key={t.id}
          to={plug.deal ? { k: 'deal', market: t.market, id: t.id } : null}
          name={baseOf(plug, t.market)}
          sub={endedBy(t)}
          b={<Sum of={t.result} />}
          d={<span className="dim">{day(t.closedAt)}</span>}
        />
      ))}
      {of.length > most ? (
        <button type="button" className="further" onClick={() => more(most + 20)}>
          Show older
        </button>
      ) : null}
    </div>
  );
}

export function Results(): JSX.Element | null {
  const plug = usePlug(),
    listed = useKnown(everyTrade(plug)),
    noted = useNoted(plug),
    untold = useLive(plug.money?.untold ?? NOT_YET),
    cut = useLive(plug.money?.cut ?? NOT_YET),
    [period, during] = useState<Period>('30d'),
    [picked, by] = useState<GroupBy | null>(null),
    [every, more] = useState(false),
    [open, show] = useState<string | null>(null),
    measures = useKnown(plug.measured),
    all = useMemo(() => {
      const named = listed && noted ? withSetups(listed, noted) : listed;
      return named && measures ? withRisk(named, measures) : named;
    }, [listed, noted, measures]),
    // Every fresh list of trades asks what time it is, which is often enough for where "7 days" begins.
    from = useMemo(() => periodStart(period, all ? Date.now() : 0), [all, period]),
    shown = useMemo(() => closedIn(all ?? [], { from }), [all, from]),
    named = !!noted?.setups.length,
    group = named ? (picked ?? 'Setup') : 'Market',
    groups = useMemo(() => groupsOf(shown, group), [shown, group]),
    r = useMemo(() => tradeResults(shown), [shown]),
    // To the cent the figure above, as Activity on the Mac writes them.
    { lines } = useMemo(
      () =>
        groupedCents(
          groups.map((one) => ({ sum: one.results.total, all: { length: one.results.count } })),
          round(r.total, 2, 'half-up'),
          r.total,
        ),
      [groups, r],
    );
  // Before the first trade closed there is nothing to choose a time for, and the room says so itself.
  if (!all?.length) return null;
  const notes = resultsNotes({
    of: r,
    all,
    from,
    untold: plug.money?.untold && (untold.is === 'known' ? untold.value : null),
    cut: cut.is === 'known' && cut.value,
    whole: !!plug.money?.trades,
  });
  return (
    <Pane className="results" label="Your results">
      <Title>Your results</Title>
      <div className="filter">
        <Lens<Period> of={TIMES} on={period} set={during} label="Closed in" />
      </div>
      {r.count ? (
        <div className="facts">
          <Fact name={`Win rate, ${r.won} of ${r.count}`}>{pct(r.winRate, 1, false)}</Fact>
          <Fact name="Average win">
            <Sum of={r.averageWin} />
          </Fact>
          <Fact name="Average loss">
            <Sum of={r.averageLoss} />
          </Fact>
          <Fact name="Average trade">
            <Sum of={r.average} />
          </Fact>
          <Fact name="Profit factor">{factorSaid(r)}</Fact>
          {r.risked ? (
            <Fact name={`For each $1 at risk, ${r.risked} of ${r.count}`}>
              <Sum of={r.averageR} />
            </Fact>
          ) : null}
          <Fact name="All of them, fees inside">
            <Sum of={r.total} />
          </Fact>
        </div>
      ) : null}
      {notes.length ? <p className="words">{notes.join('. ')}.</p> : null}
      {named && r.count ? (
        <div className="filter">
          <Lens<GroupBy> of={BY} on={group} set={by} label="Compare by" />
        </div>
      ) : null}
      {groups.slice(0, every ? undefined : ROWS).map(({ name, market, results: one }, i) => (
        <Fragment key={name}>
          <Line
            face={market ? <Face of={baseOf(plug, market)} share={isShare(plug, market)} /> : <Sign of="chart" />}
            name={market ? baseOf(plug, market) : name}
            sub={`${one.won} of ${one.count} won`}
            b={<Sum of={lines[i]!} />}
            d={<span className="dim">{one.average === null ? '' : `${cash(one.average, true)} each`}</span>}
            press={() => show(open === name ? null : name)}
            chosen={open === name}
          />
          {open === name ? <Ended key={`${group} ${period}`} of={closedIn(shown, { only: { by: group, name } })} /> : null}
        </Fragment>
      ))}
      {!every && groups.length > ROWS ? (
        <button type="button" className="further" onClick={() => more(true)}>
          Show all {groups.length}
        </button>
      ) : null}
    </Pane>
  );
}
