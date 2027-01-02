/** What the closed trades came to, for a time, a market and a side: the sums above, and under them the same sums side by side. */
import { useMemo, type ReactNode } from 'react';
import { age } from '../../../base/format';
import { counted, factorSaid, resultsNotes, riskSaid } from '../../../base/results-said';
import { withChecks } from '../../../base/trade-checks';
import { withSetups } from '../../../base/trade-notes';
import { GROUPS, NO_SETUP, PERIODS, closedIn, groupsOf, periodStart, tradeResults, withRisk } from '../../../base/trade-results';
import type { Closed, GroupBy, Period, TradeGroup, TradeResults } from '../../../base/trade-results';
import type { Known, Live, MarketId, Side } from '../../../plug';
import { NOT_YET } from '../../../base/known';
import { useChecked } from '../../../base/use-checked';
import { useNoted } from '../../../base/use-note';
import { Buffered, Pair, Tabs, base, called, cash, pct, tone, useFeed, useNow, usePlug, useShell, useStored, val } from '../core';
import { pressRow } from '../look/walk';
import './results.css';

interface View {
  period: Period;
  by: GroupBy;
}
const FIRST: View = { period: '30d', by: 'Market' };
/** What is said of trades that ended and stand in no sum. */
type Untold = Live<readonly { market: MarketId; at: number }[]>;

const average = (of: string | null): string => (of === null ? '–' : cash(of, true));

interface Kept extends View {
  market?: MarketId;
  side?: Side;
  setup?: string;
  /** A line of the comparison that no list above can choose, such as a weekday. */
  only?: { by: GroupBy; name: string };
}
type Shown = Closed & { readonly setup?: string | null };
/** Which closed trades are meant. Results adds them up and Closed trades lists them, so a figure and its list are always of the same trades. */
export function usePick<T extends Closed>(listed: readonly T[] | null, utcDays?: boolean) {
  const p = usePlug(),
    [kept, keep] = useStored<Kept>('results', FIRST),
    // Whatever an older page kept: only what is still offered counts.
    period = PERIODS.includes(kept.period) ? kept.period : FIRST.period,
    // A borrowed account's trades don't say when they opened, and none of them has a note.
    noted = useNoted(p),
    checked = useChecked(p),
    named = useMemo(
      (): readonly (T & Shown)[] | null =>
        noted && listed?.every((one) => one.openedAt !== undefined)
          ? withSetups(listed as readonly (T & { openedAt: number })[], noted)
          : listed,
      [listed, noted],
    ),
    measures = val(useFeed((!p.borrowed && p.measured) || NOT_YET)),
    all = useMemo((): readonly (T & Shown)[] | null => {
      const ticked =
        named && checked && named.every((one) => one.openedAt !== undefined)
          ? withChecks(named as readonly (T & Shown & { openedAt: number })[], checked)
          : named;
      return ticked && measures ? withRisk(ticked, measures) : ticked;
    }, [named, checked, measures]),
    // Once a minute is enough for where "7d" begins.
    minute = useNow(60_000),
    from = periodStart(period, minute, utcDays),
    markets = useMemo(() => [...new Set((all ?? []).map((one) => one.market))].sort((a, b) => base(a).localeCompare(base(b))), [all]),
    market = kept.market && markets.includes(kept.market) ? kept.market : null,
    side = kept.side ?? null,
    setups = useMemo(() => [...new Set((all ?? []).flatMap((one) => one.setup ?? []))].sort((a, b) => a.localeCompare(b)), [all]),
    setup = kept.setup && (kept.setup === NO_SETUP || setups.includes(kept.setup)) && setups.length ? kept.setup : null,
    whole = !!all?.some((one) => one.openedAt !== undefined),
    offered = GROUPS.filter((one) =>
      one === 'Setup' ? !!p.notes && whole : one === 'Checklist' ? !!checked && whole : whole || one === 'Market' || one === 'Side',
    ),
    by = offered.includes(kept.by) ? kept.by : FIRST.by,
    only = kept.only && offered.includes(kept.only.by) ? kept.only : null;
  const shown = useMemo(() => closedIn(all ?? [], { from, market, side, setup, only }), [all, from, market, side, setup, only]);
  /** Everything a line of the comparison stands for, and nothing else. */
  const pick = ({ name, market: id }: TradeGroup) => {
    if (by === 'Market') keep({ ...kept, market: id! });
    else if (by === 'Setup') keep({ ...kept, setup: name });
    else if (by === 'Side') keep({ ...kept, side: name === 'Long' ? 'long' : 'short' });
    else keep({ ...kept, only: { by, name } });
  };
  return { all, shown, noted, measures, period, from, markets, market, side, setups, setup, offered, by, only, kept, keep, pick };
}
type Pick = ReturnType<typeof usePick>;

export function PickBar({ of: o, compare, children }: { of: Pick; compare?: boolean; children?: ReactNode }) {
  const { kept, keep } = o,
    choose = (name: 'market' | 'side' | 'setup', value: string) => {
      const { [name]: _, ...rest } = kept;
      keep(value ? { ...rest, [name]: value } : rest);
    };
  return (
    <div className="resultsPick">
      <Tabs items={PERIODS} value={o.period} onChange={(period) => keep({ ...kept, period })} label="Closed in" />
      {children}
      {o.only && (
        <button
          className="resultsOnly"
          aria-label={`${o.only.by}: ${o.only.name}. Show all again`}
          onClick={() => {
            const { only: _, ...rest } = kept;
            keep(rest);
          }}
        >
          {o.only.name} <span aria-hidden>×</span>
        </button>
      )}
      <select aria-label="Market" value={o.market ?? ''} onChange={(e) => choose('market', e.target.value)}>
        <option value="">All markets</option>
        {o.markets.map((id) => (
          <option key={id} value={id}>
            {called(id)}
          </option>
        ))}
      </select>
      <select aria-label="Side" value={o.side ?? ''} onChange={(e) => choose('side', e.target.value)}>
        <option value="">Both sides</option>
        <option value="long">Long</option>
        <option value="short">Short</option>
      </select>
      {!!o.setups.length && (
        <select aria-label="Setup" value={o.setup ?? ''} onChange={(e) => choose('setup', e.target.value)}>
          <option value="">All setups</option>
          {[...o.setups, NO_SETUP].map((one) => (
            <option key={one} value={one}>
              {one}
            </option>
          ))}
        </select>
      )}
      {compare && (
        <select aria-label="Compare by" value={o.by} onChange={(e) => keep({ ...kept, by: e.target.value as GroupBy })}>
          {o.offered.map((one) => (
            <option key={one} value={one}>
              By {one.toLowerCase()}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}
/** What the person's own list leaves out, in words, for wherever it is shown. */
export function useGaps({ shown, all, from, market, side }: Pick): string[] {
  const { money } = usePlug(),
    untold = useFeed(money?.untold ?? NOT_YET),
    cut = useFeed(money?.cut ?? NOT_YET);
  return resultsNotes({
    of: { count: shown.length },
    all: all ?? [],
    from,
    market,
    side,
    untold: money?.untold && read(untold),
    cut: !!read(cut),
    whole: !!money?.trades,
    judged: false,
  });
}

/** `since`: where nothing older is read, and why. `note`: what this account's results leave out. `list`: shows the trades behind a figure. */
export function Results({
  of,
  since,
  note,
  utcDays,
  list,
}: {
  of: Live<readonly Closed[]>;
  since?: string | undefined;
  note?: string | undefined;
  /** They only say on which UTC day they closed. */
  utcDays?: boolean;
  list?: () => void;
}) {
  const p = usePlug(),
    known = useFeed(of),
    picked = usePick(val(known) ?? null, utcDays),
    { all, shown, noted, from, market, side, setups, by, pick } = picked,
    sums = useMemo(() => tradeResults(shown), [shown]),
    groups = useMemo(() => groupsOf(shown, by), [shown, by]);
  const own = since === undefined && note === undefined;
  return (
    <>
      <PickBar of={picked} compare />
      <div className="scroll historyTable results" onClick={pressRow}>
        <Buffered of={known}>
          {!!all && (
            <>
              {sums.count ? <Sums of={sums} funded={!note} /> : null}
              <Notes
                count={sums.count}
                all={all}
                from={from}
                market={market}
                side={side}
                untold={own ? p.money?.untold : undefined}
                cut={own ? p.money?.cut : undefined}
                whole={!own || !!p.money?.trades}
                more={[since, note]}
              />
              {sums.count && by === 'Setup' && !setups.length ? (
                <p className="resultsNotes muted">
                  {noted ? 'Use “Note” on a closed trade to add a setup.' : 'Notes can’t be read right now.'}
                </p>
              ) : sums.count ? (
                <Groups
                  of={groups}
                  by={by}
                  list={
                    list &&
                    ((one) => {
                      pick(one);
                      list();
                    })
                  }
                />
              ) : null}
            </>
          )}
        </Buffered>
      </div>
    </>
  );
}

function Sums({ of: r, funded }: { of: TradeResults; /** Their funding is in it. */ funded: boolean }) {
  const facts: readonly (readonly [string, string, string?, string?])[] = [
    ['Result', cash(r.total, true), tone(r.total), `Every closed trade together, after fees${funded ? ' and funding' : ''}`],
    [
      'Win rate',
      `${pct(r.winRate, 1, false)} `,
      '',
      `${r.won} won, ${r.lost} lost${r.even ? `, ${r.even} broke even` : ''}. Break-even trades count toward the total only.`,
    ],
    ['Average trade', average(r.average), tone(r.average), 'Total PnL divided by closed trades'],
    ['Average win', average(r.averageWin), tone(r.averageWin), counted(r.won, 'trade')],
    ['Average loss', average(r.averageLoss), tone(r.averageLoss), counted(r.lost, 'trade')],
    ['Profit factor', factorSaid(r), '', 'Gross profit divided by gross loss.'],
    ...(r.risked
      ? ([
          [
            'Average R',
            `${riskSaid(r.averageR)} `,
            tone(r.averageR),
            'Average PnL per dollar of initial risk. Excludes trades opened without a stop loss.',
          ],
        ] as const)
      : []),
    ['Best', average(r.best), tone(r.best)],
    ['Worst', average(r.worst), tone(r.worst)],
    ['Max drawdown', cash(r.drawdown, true), tone(r.drawdown), 'Largest peak-to-trough drop in cumulative closed PnL'],
    ...(r.heldWon === null && r.heldLost === null
      ? []
      : ([
          [
            'Avg. hold · Wins / losses',
            `${r.heldWon === null ? '–' : age(0, r.heldWon)} / ${r.heldLost === null ? '–' : age(0, r.heldLost)}`,
            '',
            'How long winners and losers were open on average',
          ],
        ] as const)),
  ];
  return (
    <div className="resultsSums">
      {facts.map(([name, says, ink, title]) => (
        <div key={name} title={title}>
          <Pair name={name}>
            <span className={ink}>{says}</span>
            {name === 'Win rate' && (
              <small className="muted">
                {r.won} of {r.count}
              </small>
            )}
            {name === 'Average R' && (
              <small className="muted">
                {r.risked} of {r.count}
              </small>
            )}
          </Pair>
        </div>
      ))}
    </div>
  );
}

const read = <T,>(of: Known<T>): T | null => (of.is === 'known' ? of.value : null);
/** Everything a reader has to know before believing the sums: how few they are, and what stands in none of them. */
function Notes({
  count,
  untold,
  cut,
  more,
  ...of
}: {
  count: number;
  all: readonly Closed[];
  from: number;
  market: MarketId | null;
  side: Side | null;
  untold: Untold | undefined;
  cut: Live<boolean> | undefined;
  whole: boolean;
  more: readonly (string | undefined)[];
}) {
  const left = useFeed(untold ?? NOT_YET),
    older = useFeed(cut ?? NOT_YET);
  const says = [...resultsNotes({ ...of, of: { count }, untold: untold && read(left), cut: !!read(older) }), ...more.filter(Boolean)];
  return says.length ? <p className="resultsNotes muted">{says.join(' · ')}</p> : null;
}

function Groups({ of, by, list }: { of: readonly TradeGroup[]; by: GroupBy; list?: ((one: TradeGroup) => void) | undefined }) {
  const { go } = useShell(),
    risked = of.some((one) => one.results.risked);
  return (
    <table aria-label={`Results by ${by.toLowerCase()}`}>
      <thead>
        <tr>
          {[
            by,
            'Trades',
            'Win rate',
            'Average win',
            'Average loss',
            'Average trade',
            ...(risked ? ['Average R'] : []),
            'Profit factor',
            'Result',
          ].map((name) => (
            <th key={name}>{name}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {of.map((one) => {
          const { name, market, results: r } = one,
            said = market ? base(market) : name;
          return (
            <tr key={name}>
              <td>
                {market ? (
                  <button onClick={() => go('desk', market)} title={called(market)}>
                    <b>{base(market)}</b>
                  </button>
                ) : list ? (
                  <button onClick={() => list(one)} title="Show these trades">
                    <b>{name}</b>
                  </button>
                ) : (
                  name
                )}
              </td>
              <td>
                {list ? (
                  <button
                    className="resultsCount"
                    onClick={() => list(one)}
                    title="Show these trades"
                    aria-label={`${said}: show ${counted(r.count, 'trade')}`}
                  >
                    {r.count}
                  </button>
                ) : (
                  r.count
                )}
              </td>
              <td>{pct(r.winRate, 1, false)}</td>
              <td className={tone(r.averageWin)}>{average(r.averageWin)}</td>
              <td className={tone(r.averageLoss)}>{average(r.averageLoss)}</td>
              <td className={tone(r.average)}>{average(r.average)}</td>
              {risked && <td className={tone(r.averageR)}>{riskSaid(r.averageR)}</td>}
              <td>{factorSaid(r)}</td>
              <td className={tone(r.total)}>{cash(r.total, true)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
