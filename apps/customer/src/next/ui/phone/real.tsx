/** "Your real trades" on the phone: paste the public address you already trade with, and read what made and lost the money. The window of the desk, in one pane. */
import { useMemo, useState, type JSX } from 'react';
import { cmp, neg } from '../../base/dec.ts';
import { dateWords } from '../../base/locale.ts';
import { besideOf, costsOf, findingsOf, sinceOf, unfundedOf, type Behind } from '../../base/real-said.ts';
import { factorSaid } from '../../base/results-said.ts';
import { closedIn, groupsOf, tradeResults, type GroupBy } from '../../base/trade-results.ts';
import { REAL_ASKS, shortOf, useReal } from '../../base/use-real.ts';
import type { RealPast, RealTrade, RealTrades } from '../../plug/real-trades.ts';
import { Face, Sign, day, usePlug } from '../columns/kit.tsx';
import { cash, pct, tone } from '../columns/figure.ts';
import { baseOf } from '../columns/trail.ts';
import { Lens } from '../glass/parts.tsx';
import { Fact } from './forms.tsx';
import { Line, Title, isShare } from './home.tsx';
import { Pane } from './pool.tsx';
import './real.css';

const BY = [
  ['Market', 'Coin'],
  ['Side', 'Side'],
  ['Time held', 'Held'],
  ['Weekday', 'Day'],
  ['Hour opened', 'Hour'],
] as const satisfies readonly (readonly [GroupBy, string])[];
const ROWS = 5;
const Sum = ({ of }: { of: string | null }): JSX.Element => <span className={tone(of)}>{of === null ? '–' : cash(of, true)}</span>;

export function Real({ real }: { real: RealTrades }): JSX.Element {
  const { now, address, type, pasted, read, forget } = useReal(usePlug(), real, false);
  return (
    <Pane className="results real" label="Your real trades">
      <Title
        more={
          forget ? (
            <button type="button" className="real-forget" onClick={forget}>
              Forget it
            </button>
          ) : null
        }
      >
        Your real trades
      </Title>
      <form
        className="real-ask"
        onSubmit={(e) => {
          e.preventDefault();
          read();
        }}
      >
        <input
          type="text"
          aria-label="Public address"
          placeholder="Address you trade with"
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          value={address}
          onChange={(e) => type(e.target.value)}
          onPaste={(e) => {
            if (pasted(e.clipboardData.getData('text'))) e.preventDefault();
          }}
        />
        <button type="submit" className="ph-b-save" disabled={!address.trim() || now.at === 'reading'}>
          {now.at === 'reading' ? 'Reading…' : 'Show'}
        </button>
      </form>
      {now.at === 'here' ? (
        <Past key={now.past.address} past={now.past} />
      ) : now.at === 'reading' ? (
        <p className="words" role="status">
          Reading every trade of {shortOf(now.address)}…
        </p>
      ) : now.at === 'failed' ? (
        <>
          <p className="words warn" role="alert">
            {now.words}
          </p>
          {now.others.map((one) => (
            <Line key={one.address} name={one.name} sub={shortOf(one.address)} press={() => read(one.address)} />
          ))}
        </>
      ) : (
        <p className="words">{REAL_ASKS}</p>
      )}
    </Pane>
  );
}

const sameAs = (a: Behind, b: Behind | null): boolean => JSON.stringify(a) === JSON.stringify(b);

function Past({ past }: { past: RealPast }): JSX.Element {
  const plug = usePlug(),
    { trades, address, byKey, fundingApart, coming } = past,
    [open, show] = useState<Behind | null>(null),
    [by, compare] = useState<GroupBy>('Market'),
    [every, more] = useState(false),
    funded = fundingApart !== null,
    says = useMemo(() => findingsOf(trades, funded), [trades, funded]),
    sums = useMemo(() => costsOf(trades), [trades]),
    r = useMemo(() => tradeResults(trades), [trades]),
    groups = useMemo(() => groupsOf(trades, by), [trades, by]);
  const press = (of: Behind) => show(sameAs(of, open) ? null : of);
  return (
    <>
      <p className="words">
        <b>Public account {shortOf(address)}</b> · Look only{byKey ? ' · What you pasted is its trading key' : ''}
      </p>
      <p className={coming === 'older' || past.olderUnread ? 'words warn' : 'words'}>{sinceOf(past, dated)}</p>
      {trades.length ? null : <p className="words">No trade has closed here yet.</p>}
      {says.map(({ id, parts }, i) => (
        <div key={id}>
          <p className={i < 2 ? 'words real-says first' : 'words real-says'}>
            {parts.map(({ words, of, tone: ink }, k) =>
              of ? (
                <button
                  key={k}
                  type="button"
                  className={tone(ink === 'pos' ? '1' : '-1')}
                  aria-expanded={sameAs(of, open)}
                  onClick={() => press(of)}
                >
                  {words}
                </button>
              ) : (
                words
              ),
            )}
          </p>
          {open && parts.some(({ of }) => of && sameAs(of, open)) ? <Ended of={trades} behind={open} /> : null}
        </div>
      ))}
      {trades.length ? (
        <>
          <div className="facts">
            <Fact name="Before costs">
              <Sum of={sums.made} />
            </Fact>
            <Fact name="Fees">{cash(neg(sums.fees), true)}</Fact>
            <Fact name="Funding">{funded ? cash(sums.funding, true) : coming ? 'Reading…' : 'Not known'}</Fact>
            <Fact name="Result">
              <Sum of={sums.result} />
            </Fact>
            <Fact name={`Win rate, ${r.won} of ${r.count}`}>{pct(r.winRate, 1, false)}</Fact>
            <Fact name="Average win">
              <Sum of={r.averageWin} />
            </Fact>
            <Fact name="Average loss">
              <Sum of={r.averageLoss} />
            </Fact>
            <Fact name="Profit factor">{factorSaid(r)}</Fact>
          </div>
          <p className="words">{[unfundedOf(past), ...besideOf(past)].filter(Boolean).join('. ')}</p>
          <div className="filter">
            <Lens<GroupBy>
              of={BY}
              on={by}
              set={(next) => {
                compare(next);
                show(null);
                more(false);
              }}
              label="Compare by"
            />
          </div>
          {groups.slice(0, every ? undefined : ROWS).map(({ name, market, results: one }) => {
            const of: Behind = { only: { by, name } };
            return (
              <div key={name}>
                <Line
                  face={market ? <Face of={baseOf(plug, market)} share={isShare(plug, market)} /> : <Sign of="chart" />}
                  name={market ? baseOf(plug, market) : name}
                  sub={`${one.won} of ${one.count} won`}
                  b={<Sum of={one.total} />}
                  d={<span className="dim">{one.average === null ? '' : `${cash(one.average, true)} each`}</span>}
                  press={() => press(of)}
                  chosen={sameAs(of, open)}
                />
                {sameAs(of, open) ? <Ended of={trades} behind={of} /> : null}
              </div>
            );
          })}
          {!every && groups.length > ROWS ? (
            <button type="button" className="further" onClick={() => more(true)}>
              Show all {groups.length}
            </button>
          ) : null}
        </>
      ) : null}
    </>
  );
}
const dated = (at: number): string => dateWords(at, { day: 'numeric', month: 'short', year: 'numeric' });

/** The trades behind a part, the newest first unless the words are about the worst. They lead nowhere: this isn't an account here. */
function Ended({ of, behind }: { of: readonly RealTrade[]; behind: Behind }): JSX.Element {
  const plug = usePlug(),
    [most, more] = useState(ROWS),
    rows = useMemo(() => {
      const found = closedIn(of, {
        from: -Infinity,
        ...(behind.side ? { side: behind.side } : {}),
        ...(behind.market ? { market: behind.market } : {}),
        ...(behind.only ? { only: behind.only } : {}),
      });
      return behind.worst ? [...found].sort((a, b) => cmp(a.result, b.result)) : found;
    }, [of, behind]);
  return (
    <div className="ended">
      {rows.slice(0, most).map((one) => (
        <Line
          key={one.id}
          name={baseOf(plug, one.market)}
          sub={`${one.side === 'long' ? 'Long' : 'Short'}${one.ended ? ', liquidated' : ''}`}
          b={<Sum of={one.result} />}
          d={<span className="dim">{day(one.closedAt)}</span>}
        />
      ))}
      {rows.length > most ? (
        <button type="button" className="further" onClick={() => more(most + 20)}>
          Show more
        </button>
      ) : null}
    </div>
  );
}
