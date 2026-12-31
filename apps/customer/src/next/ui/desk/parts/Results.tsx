/** What the closed trades came to, for a time, a market and a side: the sums above, and under them the same sums side by side. */
import { useMemo } from 'react';
import { dayDate } from '../../../base/shared';
import { age, money } from '../../../base/format';
import { withSetups } from '../../../base/trade-notes';
import { FEW, GROUPS, NO_SETUP, PERIODS, closedIn, groupsOf, periodStart, tradeResults } from '../../../base/trade-results';
import type { Closed, GroupBy, Period, TradeGroup, TradeResults } from '../../../base/trade-results';
import type { Known, Live, MarketId, Side } from '../../../plug';
import { NOT_YET } from '../../../base/known';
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

const counted = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;
const factor = (r: TradeResults): string => (r.profitFactor === null ? (r.won ? 'No losses' : '–') : money(r.profitFactor));
const average = (of: string | null): string => (of === null ? '–' : cash(of, true));

/** `since`: where nothing older is read, and why. `note`: what this account's results leave out. */
export function Results({
  of,
  since,
  note,
  utcDays,
}: {
  of: Live<readonly Closed[]>;
  since?: string | undefined;
  note?: string | undefined;
  /** They only say on which UTC day they closed. */
  utcDays?: boolean;
}) {
  const p = usePlug(),
    known = useFeed(of),
    [kept, keep] = useStored<View & { market?: MarketId; side?: Side; setup?: string }>('results', FIRST),
    // Whatever an older page kept: only what is still offered counts.
    period = PERIODS.includes(kept.period) ? kept.period : FIRST.period,
    listed = val(known),
    // A borrowed account's trades don't say when they opened, and none of them has a note.
    noted = useNoted(p),
    all = useMemo(
      () =>
        noted && listed?.every((one) => one.openedAt !== undefined)
          ? withSetups(listed as readonly (Closed & { openedAt: number })[], noted)
          : listed,
      [listed, noted],
    ),
    // Once a minute is enough for where "7d" begins.
    minute = useNow(60_000),
    from = periodStart(period, minute, utcDays),
    markets = useMemo(() => [...new Set((all ?? []).map((one) => one.market))].sort((a, b) => base(a).localeCompare(base(b))), [all]),
    market = kept.market && markets.includes(kept.market) ? kept.market : null,
    side = kept.side ?? null,
    setups = useMemo(() => [...new Set((all ?? []).flatMap((one) => one.setup ?? []))].sort((a, b) => a.localeCompare(b)), [all]),
    setup = kept.setup && (kept.setup === NO_SETUP || setups.includes(kept.setup)) && setups.length ? kept.setup : null,
    whole = all?.some((one) => one.openedAt !== undefined),
    offered = GROUPS.filter((one) => (one === 'Setup' ? !!p.notes && whole : whole || one === 'Market' || one === 'Side')),
    by = offered.includes(kept.by) ? kept.by : FIRST.by;
  const shown = useMemo(() => closedIn(all ?? [], { from, market, side, setup }), [all, from, market, side, setup]),
    sums = useMemo(() => tradeResults(shown), [shown]),
    groups = useMemo(() => groupsOf(shown, by), [shown, by]);
  const own = since === undefined && note === undefined;
  return (
    <>
      <div className="resultsPick">
        <Tabs items={PERIODS} value={period} onChange={(next) => keep({ ...kept, period: next })} label="Closed in" />
        <select
          aria-label="Market"
          value={market ?? ''}
          onChange={(e) => {
            const { market: _, ...rest } = kept;
            keep(e.target.value ? { ...rest, market: e.target.value } : rest);
          }}
        >
          <option value="">All markets</option>
          {markets.map((id) => (
            <option key={id} value={id}>
              {called(id)}
            </option>
          ))}
        </select>
        <select
          aria-label="Side"
          value={side ?? ''}
          onChange={(e) => {
            const { side: _, ...rest } = kept;
            keep(e.target.value ? { ...rest, side: e.target.value as Side } : rest);
          }}
        >
          <option value="">Both sides</option>
          <option value="long">Long</option>
          <option value="short">Short</option>
        </select>
        {!!setups.length && (
          <select
            aria-label="Setup"
            value={setup ?? ''}
            onChange={(e) => {
              const { setup: _, ...rest } = kept;
              keep(e.target.value ? { ...rest, setup: e.target.value } : rest);
            }}
          >
            <option value="">All setups</option>
            {[...setups, NO_SETUP].map((one) => (
              <option key={one} value={one}>
                {one}
              </option>
            ))}
          </select>
        )}
        <select aria-label="Compare by" value={by} onChange={(e) => keep({ ...kept, by: e.target.value as GroupBy })}>
          {offered.map((one) => (
            <option key={one} value={one}>
              By {one.toLowerCase()}
            </option>
          ))}
        </select>
      </div>
      <div className="scroll historyTable results" onClick={pressRow}>
        <Buffered of={known}>
          {!!all && (
            <>
              {sums.count ? <Sums of={sums} funded={!note} /> : null}
              <Notes
                count={sums.count}
                nothing={all.length ? `No ${side ? `${side} ` : ''}trade closed in this selection` : 'No closed trades yet'}
                from={from}
                market={market}
                side={side}
                untold={own ? p.money?.untold : undefined}
                cut={own ? p.money?.cut : undefined}
                oldest={all.reduce((first, one) => Math.min(first, one.closedAt), Infinity)}
                since={since ?? (own && !p.money?.trades ? 'Only trades that began in the last 7 days are read here' : undefined)}
                note={note}
              />
              {sums.count && by === 'Setup' && !setups.length ? (
                <p className="resultsNotes muted">
                  {noted ? 'No trade has a setup yet. Give it one with “Note” beside the trade' : 'Your notes aren’t read yet'}
                </p>
              ) : sums.count ? (
                <Groups of={groups} by={by} />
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
      `${r.won} won, ${r.lost} lost${r.even ? `, ${r.even} broke even` : ''}. A break-even trade counts as a trade and as neither.`,
    ],
    ['Average trade', average(r.average), tone(r.average), 'What one trade brought on average'],
    ['Average win', average(r.averageWin), tone(r.averageWin), counted(r.won, 'trade')],
    ['Average loss', average(r.averageLoss), tone(r.averageLoss), counted(r.lost, 'trade')],
    ['Profit factor', factor(r), '', 'What the winners made for each dollar the losers lost. Above 1 it earns money.'],
    ['Best', average(r.best), tone(r.best)],
    ['Worst', average(r.worst), tone(r.worst)],
    ['Deepest fall', cash(r.drawdown, true), tone(r.drawdown), 'The furthest these results fell from their highest point, trade by trade'],
    ...(r.heldWon === null && r.heldLost === null
      ? []
      : ([
          [
            'Held, won / lost',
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
  nothing,
  from,
  market,
  side,
  untold,
  cut,
  oldest,
  since,
  note,
}: {
  count: number;
  nothing: string;
  from: number;
  market: MarketId | null;
  side: Side | null;
  untold: Untold | undefined;
  cut: Live<boolean> | undefined;
  oldest: number;
  since: string | undefined;
  note: string | undefined;
}) {
  const left = useFeed(untold ?? NOT_YET),
    older = useFeed(cut ?? NOT_YET),
    missing = read(left)?.filter((one) => one.at >= from && (!market || one.market === market)).length ?? 0;
  const says = [
    count ? null : nothing,
    count && count < FEW ? `${counted(count, 'trade')}: fewer than ${FEW} say little about the next one` : null,
    missing
      ? `${counted(missing, 'more trade')}${side ? ', long or short,' : ''} closed and can’t be counted: the exchange doesn’t list all of it`
      : null,
    untold && !read(left) ? 'Whether trades are missing here isn’t known yet' : null,
    read(older) && oldest > from ? `The exchange lists no trade before ${dayDate(oldest)}` : null,
    since,
    note,
  ].filter(Boolean);
  return says.length ? <p className="resultsNotes muted">{says.join(' · ')}</p> : null;
}

function Groups({ of, by }: { of: readonly TradeGroup[]; by: GroupBy }) {
  const { go } = useShell();
  return (
    <table aria-label={`Results by ${by.toLowerCase()}`}>
      <thead>
        <tr>
          {[by, 'Trades', 'Win rate', 'Average win', 'Average loss', 'Average trade', 'Profit factor', 'Result'].map((name) => (
            <th key={name}>{name}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {of.map(({ name, market, results: r }) => (
          <tr key={name}>
            <td>
              {market ? (
                <button onClick={() => go('desk', market)} title={called(market)}>
                  <b>{base(market)}</b>
                </button>
              ) : (
                name
              )}
            </td>
            <td>{r.count}</td>
            <td>{pct(r.winRate, 1, false)}</td>
            <td className={tone(r.averageWin)}>{average(r.averageWin)}</td>
            <td className={tone(r.averageLoss)}>{average(r.averageLoss)}</td>
            <td className={tone(r.average)}>{average(r.average)}</td>
            <td>{factor(r)}</td>
            <td className={tone(r.total)}>{cash(r.total, true)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
