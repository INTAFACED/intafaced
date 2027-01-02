/**
 * What somebody really made on the exchange they already use: they paste the public address, and the first sentences say what made the money and what
 * lost it. A window of its own over a locked desk, with an engine that has nothing of their account here, so nothing can be sent from it and nothing of
 * it is taken for theirs. Results are the ones of Results, and every figure opens its trades.
 */
import { useMemo } from 'react';
import { cmp } from '../../../base/dec';
import { age } from '../../../base/format';
import { still } from '../../../base/known';
import { besideOf, costsOf, findingsOf, sinceOf, unfundedOf, type Behind, type Finding } from '../../../base/real-said';
import { REAL_ASKS, shortOf, useReal } from '../../../base/use-real';
import { counted } from '../../../base/results-said';
import { tradeResults } from '../../../base/trade-results';
import type { RealPast, RealTrade, RealTrades as Real } from '../../../plug/real-trades';
import { Window } from '../card';
import {
  Engine,
  Pair,
  Tabs,
  base,
  called,
  cash,
  clock,
  day,
  price,
  tone,
  units,
  usePlug,
  useShell,
  useFeed,
  useStored,
  val,
} from '../core';
import { usePlayed } from '../after/SaidWas';
import { Table } from './History';
import { PickBar, Results, usePick } from './Results';
import './real-trades.css';

const TITLE = 'Your real trades';
export function RealTrades({ real }: { real: Real }) {
  const { popup } = useShell(),
    { now, address, type, pasted, read, forget } = useReal(usePlug(), real, true);
  return (
    <Window title={TITLE} kind={now.at === 'here' ? 'realTrades told' : 'realTrades'} close={() => popup(null)}>
      <form
        className="realAsk"
        onSubmit={(e) => {
          e.preventDefault();
          read();
        }}
      >
        <label className="field">
          <input
            data-start
            placeholder="Paste the public address you trade with on Hyperliquid"
            aria-label="Public address"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            value={address}
            onChange={(e) => type(e.target.value)}
            onPaste={(e) => {
              // A whole address needs no second press.
              if (pasted(e.clipboardData.getData('text'))) e.preventDefault();
            }}
          />
        </label>
        <button className="primary" disabled={!address.trim() || now.at === 'reading'}>
          {now.at === 'reading' ? 'Reading…' : 'Show my trades'}
        </button>
        {forget ? (
          <button type="button" className="minor" onClick={forget}>
            Forget it
          </button>
        ) : null}
      </form>
      {now.at === 'here' ? (
        <Past real={real} past={now.past} />
      ) : now.at === 'reading' ? (
        <p role="status">Reading every trade of {shortOf(now.address)}…</p>
      ) : now.at === 'failed' ? (
        <div role="alert">
          <p className="warn">{now.words}</p>
          {now.others.length ? (
            <>
              <p>It has other accounts:</p>
              {now.others.map((one) => (
                <button className="spread" key={one.address} onClick={() => read(one.address)}>
                  {one.name} <small className="muted">{shortOf(one.address)}</small>
                </button>
              ))}
            </>
          ) : null}
        </div>
      ) : (
        <p className="muted">{REAL_ASKS}</p>
      )}
    </Window>
  );
}

/** Everything under it has an engine of these trades alone. One for each address, so what somebody chose stays while more of them arrive. */
function Past({ real, past }: { real: Real; past: RealPast }) {
  const plug = usePlug(),
    { address } = past;
  // The address is all it takes from `past`.
  const own = useMemo(() => real.desk(plug, address), [real, plug, address]);
  return (
    <Engine.Provider value={own}>
      <Told key={address} past={past} />
    </Engine.Provider>
  );
}

const TABS = ['Results', 'Trades'] as const;
const SORTS = ['Newest first', 'Worst first', 'Best first'] as const;
type Sort = (typeof SORTS)[number];

function Told({ past }: { past: RealPast }) {
  const { address, byKey, trades, coming, fundingApart } = past,
    [tab, turn] = useStored<(typeof TABS)[number]>('realTab', 'Results'),
    [sort, order] = useStored<Sort>('realSort', 'Newest first'),
    [, choose] = useStored<object>('results', {}),
    funded = fundingApart !== null,
    all = useMemo(() => still<readonly RealTrade[]>({ is: 'known', value: trades, at: 0 }), [trades]),
    says = useMemo(() => findingsOf(trades, funded), [trades, funded]),
    sums = useMemo(() => costsOf(trades), [trades]);
  const show = ({ worst, ...of }: Behind) => {
    choose({ period: 'All', by: 'Market', ...of });
    order(worst ? 'Worst first' : 'Newest first');
    turn('Trades');
  };
  const beside = besideOf(past);
  return (
    <>
      <p className="realWho" title={address}>
        <b>Public account {shortOf(address)}</b> <span>Look only</span>
        {byKey ? <span className="muted">What you pasted is its trading key</span> : null}
        <span className={coming === 'older' || past.olderUnread ? 'warn' : 'muted'}>{sinceOf(past, day)}</span>
      </p>
      {says.length ? (
        <div className="realSays" aria-live="polite">
          {says.map((one, i) => (
            <Says key={one.id} of={one} first={i < 2} show={show} />
          ))}
        </div>
      ) : (
        <p>No trade has closed here yet.</p>
      )}
      {trades.length ? (
        <>
          <div className="resultsSums realCosts">
            <Pair name="Before costs">
              <span className={tone(sums.made)}>{cash(sums.made, true)}</span>
            </Pair>
            <Pair name="Fees">{cash(cost(sums.fees), true)}</Pair>
            <Pair name="Funding">{funded ? cash(sums.funding, true) : coming ? 'Reading…' : 'Unknown'}</Pair>
            <Pair name="Result">
              <b className={tone(sums.result)}>{cash(sums.result, true)}</b>
            </Pair>
          </div>
          <div className="historyNav">
            <Tabs items={TABS} value={tab} onChange={turn} kind="under" />
          </div>
          <div className="realList">
            {tab === 'Results' ? (
              <Results of={all} since={beside.join(' · ')} note={unfundedOf(past) ?? undefined} list={() => turn('Trades')} />
            ) : (
              <Trades of={trades} sort={sort} order={order} funded={funded} address={address} />
            )}
          </div>
        </>
      ) : null}
    </>
  );
}
const cost = (paid: string): string => (paid.startsWith('-') ? paid.slice(1) : cmp(paid, '0') === 0 ? paid : `-${paid}`);

function Says({ of, first, show }: { of: Finding; first: boolean; show: (of: Behind) => void }) {
  return (
    <p className={first ? 'statement' : undefined}>
      {of.parts.map(({ words, of: behind, tone: ink }, i) =>
        behind ? (
          <button key={i} className={ink} title="Show these trades" onClick={() => show(behind)}>
            {words}
          </button>
        ) : (
          words
        ),
      )}
    </p>
  );
}

function Trades(on: { of: readonly RealTrade[]; sort: Sort; order: (next: Sort) => void; funded: boolean; address: string }) {
  const { of, sort, order, funded, address } = on;
  const play = usePlayed(),
    markets = useFeed(usePlug().markets),
    // A coin the exchange has dropped has no chart here.
    listed = useMemo(() => new Set(val(markets)?.map((one) => one.id)), [markets]),
    picked = usePick(of),
    { shown, period, market, side, only } = picked,
    total = useMemo(() => tradeResults(shown).total, [shown]),
    source = useMemo(() => {
      const way = sort === 'Worst first' ? 1 : -1;
      return still<typeof shown>({
        is: 'known',
        value: sort === 'Newest first' ? shown : [...shown].sort((a, b) => way * cmp(a.result, b.result)),
        at: 0,
      });
    }, [shown, sort]);
  return (
    <>
      <PickBar of={picked}>
        {shown.length ? (
          <small className="muted">
            {counted(shown.length, 'trade')} <span className={tone(total)}>{cash(total, true)}</span>
          </small>
        ) : null}
        <select aria-label="Order" value={sort} onChange={(e) => order(e.target.value as Sort)}>
          {SORTS.map((one) => (
            <option key={one}>{one}</option>
          ))}
        </select>
      </PickBar>
      <Table
        source={source}
        fresh={[period, market, side, only?.name, sort].join()}
        empty="No trade closed then"
        cols={['Market', 'Side', 'Size', 'Entry', 'Exit', 'Before costs', 'Fees', 'Funding', 'Result', 'Held', 'Closed']}
        row={(r) => (
          <tr key={r.id}>
            <td title={listed.has(r.market) ? called(r.market) : `${called(r.market)}, not listed any more`}>
              {listed.has(r.market) ? (
                <button
                  aria-label={`Play back ${base(r.market)} ${r.side} on the chart`}
                  onClick={() =>
                    play({
                      ...r,
                      id: `${address} ${r.id}`,
                      ended: r.ended ?? 'unknown',
                      whose: `Public account ${shortOf(address)}${r.funding === null ? ', without funding' : ''}`,
                    })
                  }
                >
                  <b>{base(r.market)}</b>
                </button>
              ) : (
                <b>{base(r.market)}</b>
              )}
            </td>
            <td>{r.side}</td>
            <td>{units(r.size)}</td>
            <td>{price(r.entry)}</td>
            <td>{price(r.exit)}</td>
            <td>{cash(r.made, true)}</td>
            <td>{cash(cost(r.fees), true)}</td>
            <td
              title={
                funded && !r.fundingWhole
                  ? 'On some days another trade stood in this market too. What both paid then is in neither.'
                  : undefined
              }
            >
              {r.funding === null ? <span className="muted">–</span> : cash(r.funding, true)}
              {r.funding !== null && !r.fundingWhole ? <span className="muted"> in part</span> : null}
            </td>
            <td className={tone(r.result)}>{cash(r.result, true)}</td>
            <td>{age(r.openedAt, r.closedAt)}</td>
            <td>
              {day(r.closedAt)} · {clock(r.closedAt)}
              {r.ended ? ' · liquidated' : ''}
            </td>
          </tr>
        )}
      />
    </>
  );
}
