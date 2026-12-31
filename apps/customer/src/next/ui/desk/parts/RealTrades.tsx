/**
 * What somebody really made on the exchange they already use: they paste the public address, and the first sentences say what made the money and what
 * lost it. A window of its own over a locked desk, with an engine that has nothing of their account here, so nothing can be sent from it and nothing of
 * it is taken for theirs. Results are the ones of Results, and every figure opens its trades.
 */
import { useEffect, useMemo, useState } from 'react';
import { cmp } from '../../../base/dec';
import { age } from '../../../base/format';
import { still } from '../../../base/known';
import { costsOf, findingsOf, type Behind, type Finding } from '../../../base/real-said';
import { counted } from '../../../base/results-said';
import { tradeResults } from '../../../base/trade-results';
import type { RealNow, RealPast, RealTrade, RealTrades as Real } from '../../../plug/real-trades';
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
  useFeed,
  usePlug,
  useShell,
  useStored,
  val,
} from '../core';
import { Table } from './History';
import { PickBar, Results, usePick } from './Results';
import './real-trades.css';

const TITLE = 'Your real trades';
const NONE: RealNow = { at: 'none' };
const shortOf = (address: string): string => `${address.slice(0, 6)}…${address.slice(-4)}`;

export function RealTrades({ real }: { real: Real }) {
  const { popup } = useShell(),
    known = useFeed(real.last),
    last = val(known) ?? '',
    now = val(useFeed(real.now)) ?? NONE,
    [typed, type] = useState<string | null>(null),
    address = typed ?? last;
  // The one they looked at last is read again by itself. Whoever looked a moment ago finds it as it stood.
  useEffect(() => {
    if (last && now.at === 'none' && typed === null) real.read(last);
  }, [last, now.at, typed, real]);
  return (
    <Window title={TITLE} kind={now.at === 'here' ? 'realTrades told' : 'realTrades'} close={() => popup(null)}>
      <form
        className="realAsk"
        onSubmit={(e) => {
          e.preventDefault();
          if (address.trim()) real.read(address);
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
              const pasted = e.clipboardData.getData('text').trim();
              if (!/^0x[0-9a-f]{40}$/i.test(pasted)) return;
              e.preventDefault();
              type(pasted);
              real.read(pasted);
            }}
          />
        </label>
        <button className="primary" disabled={!address.trim() || now.at === 'reading'}>
          {now.at === 'reading' ? 'Reading…' : 'Show my trades'}
        </button>
        {last ? (
          <button
            type="button"
            className="minor"
            onClick={() => {
              real.forget();
              type('');
            }}
          >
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
                <button
                  className="spread"
                  key={one.address}
                  onClick={() => {
                    type(one.address);
                    real.read(one.address);
                  }}
                >
                  {one.name} <small className="muted">{shortOf(one.address)}</small>
                </button>
              ))}
            </>
          ) : null}
        </div>
      ) : (
        <p className="muted">
          See what made you money and what lost it. The public address is enough: no key, no signature, and nothing can be traded from here.
          Our server reads what is public there and keeps it with the address for a quarter of an hour, for you alone. This browser
          remembers the address until you press “Forget it” or sign out.
        </p>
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
  const { address, byKey, trades, from, coming, cut, open, apart, fundingApart, coinFills, olderUnread } = past,
    [tab, turn] = useState<(typeof TABS)[number]>('Results'),
    [sort, order] = useState<Sort>('Newest first'),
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
  const oldest =
      coming === 'older'
        ? ''
        : olderUnread
          ? '. There are older trades, and they couldn’t be read right now'
          : ', the oldest trade the exchange lists',
    since = from === null ? '' : `Since ${day(from)}${oldest}`,
    missing =
      coming === 'funding'
        ? 'After fees. Funding is still being read'
        : funded
          ? ''
          : 'After fees. Funding couldn’t be read, so it is in no figure';
  const beside = [
    coming === 'older' && 'Older trades are still being read',
    missing,
    open && `${counted(open, 'trade')} still open`,
    cut &&
      `${counted(cut, 'trade')} began before that list or paid a fee that isn’t in dollars, so ${cut === 1 ? 'it isn’t' : 'they aren’t'} counted`,
    (open || cut) && cmp(apart, '0') !== 0 && `Their fills so far: ${cash(apart, true)}`,
    fundingApart !== null && cmp(fundingApart, '0') !== 0 && `${cash(fundingApart, true)} funding belongs to no single trade`,
    coinFills && `${counted(coinFills, 'time')} a coin itself was bought or sold, not counted`,
  ].filter((one) => typeof one === 'string' && one !== '');
  return (
    <>
      <p className="realWho" title={address}>
        <b>Public account {shortOf(address)}</b> <span>Look only</span>
        {byKey ? <span className="muted">What you pasted is its trading key</span> : null}
        <span className="muted">{since}</span>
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
              <Results of={all} since={beside.join(' · ')} note={funded ? undefined : ' '} list={() => turn('Trades')} />
            ) : (
              <Trades of={trades} sort={sort} order={order} funded={funded} />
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

function Trades({ of, sort, order, funded }: { of: readonly RealTrade[]; sort: Sort; order: (next: Sort) => void; funded: boolean }) {
  const picked = usePick(of),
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
            <td title={called(r.market)}>
              <b>{base(r.market)}</b>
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
