import type { ReactNode } from 'react';
import { Coin, Workspace } from '@intafaced/ui/app';
import '@intafaced/ui/app/rooms/activity.css';
import { AppScope } from '../../../../shared/app-system';
import { dec, str } from '../../../../data/decimal';
import { num } from '../deps';
import { useVenueMode, WalletBar } from '../../../trade';
import { viewHref } from '../activity-view';
import { PERP_WINDOW_DAYS, type PerpState } from '../pnl-perps';
import type { CoinResult, KnownPart, Part } from '../pnl-desk-model';
import { Amount } from './parts';
import { knownWords, pnlDeskCopy } from './pnl-desk-copy';
import { PracticeMark } from '../../../../shared/PracticeMark';

type Words = ReturnType<typeof pnlDeskCopy.useCopy>['t'];

const trendOf = (part: Part, hidden: boolean) => {
  if (hidden || part.kind !== 'value') return undefined;
  const value = dec(part.usd) ?? 0n;
  return value < 0n ? 'loss' : value > 0n ? 'gain' : undefined;
};

const negated = (part: Part): Part => {
  if (part.kind !== 'value') return part;
  const value = dec(part.usd) ?? 0n;
  return { kind: 'value', usd: str(-value) };
};

function PartText({ part, hidden, d, quiet = 'None' }: { part: Part; hidden: boolean; d: Words; quiet?: 'None' | 'Unread' | 'Reading' }) {
  if (part.kind === 'none') return <span className="pnl-quiet">{d(quiet)}</span>;
  if (part.kind === 'unknown' && part.known !== undefined) return <KnownText known={part.known} hidden={hidden} d={d} />;
  if (part.kind === 'unknown') return <span className="pnl-quiet">{d(quiet === 'None' ? 'Unknown' : quiet)}</span>;
  return <Amount value={num.moneyChange(part.usd)} hidden={hidden} />;
}

function KnownText({ known, hidden, d }: { known: KnownPart; hidden: boolean; d: Words }) {
  const trend = trendOf({ kind: 'value', usd: known.usd }, hidden);
  return (
    <span className="pnl-sofar" data-part="known" data-trend={trend}>
      <Amount value={num.moneyChange(known.usd)} hidden={hidden} />
      <small>{knownWords(known, d)}</small>
    </span>
  );
}

function Bar({ part, top, hidden }: { part: Part; top: bigint; hidden: boolean }) {
  if (hidden || part.kind !== 'value' || top === 0n) return null;
  const value = dec(part.usd) ?? 0n;
  const size = Number(((value < 0n ? -value : value) * 1000n) / top) / 10;
  return (
    <span className="pnl-bar" data-trend={trendOf(part, hidden)}>
      <i style={{ inlineSize: `${size}%` }} />
    </span>
  );
}

export function PnlDeskFrame({
  label,
  title,
  aside,
  side,
  children,
}: {
  label: string;
  title: string;
  aside?: ReactNode;
  side: ReactNode;
  children: ReactNode;
}) {
  const { t: d } = pnlDeskCopy.useCopy();
  return (
    <AppScope label={label}>
      <Workspace testId="if-money" label={label} side={side} sideLabel={d('Holdings')}>
        <section className="ws-pane pnl-top" aria-labelledby="pnl-title">
          <header className="ws-head">
            <h1 className="app-title" id="pnl-title">
              {title}
              <PracticeMark />
            </h1>
            <span className="ws-sub">{d('Words')}</span>
            {aside !== undefined ? <div className="ws-tools">{aside}</div> : null}
          </header>
        </section>
        {children}
      </Workspace>
    </AppScope>
  );
}

export interface StatementParts {
  readonly unrealised: { spot: Part; perps: Part; total: Part };
  readonly realised: { spot: Part; perps: Part; total: Part };
  readonly result: ReactNode;
  readonly resultKnown: KnownPart | null;
  readonly fees: { spot: Part; perps: Part; total: Part };
  readonly funding: Part | 'reading';
  readonly spotUnread: boolean;
  readonly perps: PerpState;
}

export function ResultStatement({ parts, hidden }: { parts: StatementParts; hidden: boolean }) {
  const { t: d } = pnlDeskCopy.useCopy();
  const venue = useVenueMode();
  const split = parts.perps !== 'absent';
  const funding: Part = parts.funding === 'reading' ? { kind: 'none' } : parts.funding;
  const fees = { spot: negated(parts.fees.spot), perps: negated(parts.fees.perps), total: negated(parts.fees.total) };
  const spotQuiet = parts.spotUnread ? 'Unread' : 'None';
  const spotFee = parts.fees.spot;
  const noSpotFees = parts.spotUnread || spotFee.kind === 'none' || (spotFee.kind === 'value' && dec(spotFee.usd) === 0n);
  const perpsQuiet = parts.perps === 'unread' ? 'Unread' : parts.perps === 'reading' ? 'Reading' : 'None';
  const fundingQuiet = parts.funding === 'reading' ? 'Reading' : perpsQuiet;
  const line = (key: string, name: string, sub: string, row: { spot: Part; perps: Part; total: Part }) => (
    <tr key={key} data-part={key}>
      <th scope="row">
        <span className="pnl-partname">{name}</span>
        <small>{sub}</small>
      </th>
      {split ? (
        <>
          <td data-num="" data-trend={trendOf(row.spot, hidden)}>
            <PartText part={row.spot} hidden={hidden} d={d} quiet={spotQuiet} />
          </td>
          <td data-num="" data-trend={trendOf(row.perps, hidden)}>
            <PartText part={row.perps} hidden={hidden} d={d} quiet={perpsQuiet} />
          </td>
        </>
      ) : null}
      <td data-num="" data-trend={trendOf(row.total, hidden)}>
        <b>
          <PartText part={row.total} hidden={hidden} d={d} quiet={spotQuiet} />
        </b>
      </td>
    </tr>
  );
  return (
    <section className="ws-pane pnl-statement" aria-labelledby="pnl-statement">
      <header className="ws-head">
        <h2 className="app-head" id="pnl-statement">
          {d('Statement')}
        </h2>
        <span className="ws-sub">{d('Statement sub')}</span>
      </header>
      <div className="ws-body">
        <table className="pnl-table">
          <thead>
            <tr>
              <th scope="col">{d('Part')}</th>
              {split ? (
                <>
                  <th scope="col" data-num="">
                    {d('Spot')}
                  </th>
                  <th scope="col" data-num="">
                    {d('Perps')}
                  </th>
                </>
              ) : null}
              <th scope="col" data-num="">
                {split ? d('Total') : d('Spot')}
              </th>
            </tr>
          </thead>
          <tbody>
            {line('unrealised', d('Price moves'), d('Price moves sub'), parts.unrealised)}
            {line('realised', d('Closed trades'), d(split ? 'Closed trades split sub' : 'Closed trades sub'), parts.realised)}
            {split ? (
              <>
                <tr data-part="fees">
                  <th scope="row">
                    <span className="pnl-partname">{d('Fees')}</span>
                    <small>{d('Fees split sub')}</small>
                  </th>
                  <td data-num="">
                    <span className="pnl-quiet">
                      {d(noSpotFees ? spotQuiet : spotFee.kind === 'unknown' ? 'Unknown' : 'Counted above')}
                    </span>
                  </td>
                  <td data-num="" data-trend={trendOf(fees.perps, hidden)}>
                    <PartText part={fees.perps} hidden={hidden} d={d} quiet={perpsQuiet} />
                  </td>
                  <td data-num="" data-trend={trendOf(fees.perps, hidden)}>
                    <b>
                      <PartText part={fees.perps} hidden={hidden} d={d} quiet={perpsQuiet} />
                    </b>
                  </td>
                </tr>
                <tr data-part="funding">
                  <th scope="row">
                    <span className="pnl-partname">{d('Funding', { days: String(PERP_WINDOW_DAYS) })}</span>
                  </th>
                  <td data-num="">
                    <span className="pnl-quiet">{d('None')}</span>
                  </td>
                  <td data-num="" data-trend={trendOf(funding, hidden)}>
                    <PartText part={funding} hidden={hidden} d={d} quiet={fundingQuiet} />
                  </td>
                  <td data-num="" data-trend={trendOf(funding, hidden)}>
                    <b>
                      <PartText part={funding} hidden={hidden} d={d} quiet={fundingQuiet} />
                    </b>
                  </td>
                </tr>
              </>
            ) : null}
            <tr data-part="result" className="pnl-sum">
              <th scope="row">
                <span className="pnl-partname">{d('Result')}</span>
              </th>
              <td colSpan={split ? 3 : 1} data-num="" className="pnl-wrap">
                <b>{parts.resultKnown !== null ? <KnownText known={parts.resultKnown} hidden={hidden} d={d} /> : parts.result}</b>
              </td>
            </tr>
            {split ? null : line('fees', d('Fees'), d('Fees sub'), fees)}
          </tbody>
        </table>
        {split || venue.mode !== 'on' ? null : (
          <div className="pnl-connect" data-perps="absent">
            <p className="pnl-note">{d('Perps absent')}</p>
            <WalletBar />
          </div>
        )}
      </div>
    </section>
  );
}

export function ByCoin({ coins, hidden, perps }: { coins: readonly CoinResult[]; hidden: boolean; perps: boolean }) {
  const { t: d } = pnlDeskCopy.useCopy();
  const top = coins.reduce((most, coin) => {
    if (coin.total.kind !== 'value') return most;
    const value = dec(coin.total.usd) ?? 0n;
    const size = value < 0n ? -value : value;
    return size > most ? size : most;
  }, 0n);
  return (
    <section className="ws-pane pnl-coins" aria-labelledby="pnl-coins">
      <header className="ws-head">
        <h2 className="app-head" id="pnl-coins">
          {d('By coin')}
          <small>{coins.length}</small>
        </h2>
        <span className="ws-sub">{d(perps ? 'By coin split sub' : 'By coin sub')}</span>
      </header>
      <div className="ws-body">
        {coins.length === 0 ? (
          <p className="pnl-note">{d('By coin none')}</p>
        ) : (
          <table className="pnl-table">
            <thead>
              <tr>
                <th scope="col">{d('Coin')}</th>
                <th scope="col" data-num="">
                  {d('Realised')}
                </th>
                <th scope="col" data-num="">
                  {d('Unrealised')}
                </th>
                <th scope="col" data-num="">
                  {d('Total')}
                </th>
                <th scope="col" className="pnl-barcell">
                  <span className="app-sr">{d('Total')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {coins.map((coin) => (
                <tr key={coin.coin} data-coin={coin.coin} data-rank={coin.rank ?? undefined}>
                  <th scope="row">
                    <a className="pnl-coin" href={viewHref('trades', coin.coin)}>
                      <Coin asset={coin.coin} />
                      <span>{coin.coin}</span>
                    </a>
                    {coin.rank !== null ? (
                      <span className="pnl-rank" data-rank={coin.rank}>
                        {d(coin.rank === 'best' ? 'Best' : 'Worst')}
                      </span>
                    ) : null}
                  </th>
                  <td data-num="" data-trend={trendOf(coin.realised, hidden)}>
                    <PartText part={coin.realised} hidden={hidden} d={d} />
                  </td>
                  <td data-num="" data-trend={trendOf(coin.unrealised, hidden)}>
                    <PartText part={coin.unrealised} hidden={hidden} d={d} />
                  </td>
                  <td data-num="" data-trend={trendOf(coin.total, hidden)}>
                    <b>
                      <PartText part={coin.total} hidden={hidden} d={d} />
                    </b>
                    {coin.total.kind === 'unknown' ? <span className="app-sr">{d('Coin unknown')}</span> : null}
                  </td>
                  <td className="pnl-barcell" aria-hidden="true">
                    <Bar part={coin.total} top={top} hidden={hidden} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}

export function PaneNote({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className="ws-pane pnl-panenote" aria-label={label}>
      <div className="ws-body">
        <p className="pnl-note">{children}</p>
      </div>
    </section>
  );
}
