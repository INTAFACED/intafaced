import { useCallback, useState, type CSSProperties } from 'react';
import { Coin, Key } from '@intafaced/ui/app';
import { num } from '../../../../data/figures';
import { dec } from '../../../../data/decimal';
import { observeResize } from '../../../../shared/outside';
import type { MarketAccount } from '../../../../shared/market-account';
import { marketsCopy } from './copy';
import { visitorCopy } from '../venue-trade/visitor-copy';
import { readsVenueDay, withDayRange } from './day-lines';
import { direction, marketName, useVenueDays, type Decimal } from './deps';
import { Pct } from './parts';
import {
  assetMoves,
  barShare,
  breadthOf,
  fitMoves,
  fundingExtremes,
  largestOf,
  mostTraded,
  nearestLiquidations,
  rankedImpact,
  sumOf,
  yearlyFunding,
  type AssetFacts,
} from './room-model';
import { baseName, displayName, isPerp, shortFundingPlaces, volumeText, type Entry } from './select';

const STICK = 54;
const DAYS_READ_ALONE = 36;
const trendOf = (value: Decimal | null | undefined) => {
  const d = direction(value);
  return d === 'up' ? 'gain' : d === 'down' ? 'loss' : undefined;
};
const bar = (share: string): CSSProperties & { '--mk-bar': string } => ({ '--mk-bar': share });

function DayRanges({
  entries,
  chosen,
  onChoose,
  quiet,
}: {
  entries: readonly Entry[];
  chosen: Entry | null;
  onChoose: (entry: Entry) => void;
  quiet: string;
}) {
  const v = visitorCopy.useCopy().t;
  const lead = new Map<string, Entry>();
  for (const entry of entries) {
    const was = lead.get(entry.market.base);
    const more = (dec(entry.ticker?.quoteVolume24h) ?? -1n) > (dec(was?.ticker?.quoteVolume24h) ?? -1n);
    if (!was || more) lead.set(entry.market.base, entry);
  }
  const leads = [...lead.values()];
  const read = useVenueDays(
    leads.filter(readsVenueDay).map((entry) => entry.market.symbol),
    DAYS_READ_ALONE,
  );
  const days = read.status === 'ready' ? read.data : {};
  const rows = leads.flatMap((one) => {
    const entry = withDayRange(one, days);
    const low = dec(entry.ticker?.low24h),
      high = dec(entry.ticker?.high24h),
      last = dec(entry.ticker?.last);
    if (low === null || high === null || last === null || high < low) return [];
    const span = high - low;
    const permille = span === 0n ? 500n : ((last < low ? 0n : last > high ? span : last - low) * 1000n) / span;
    return [{ entry, permille }];
  });
  return (
    <div className="mk-ranges">
      <p className="mk-quiet">{quiet}</p>
      {rows.length === 0 ? (
        <p className="mk-quiet">{v('No range')}</p>
      ) : (
        <ul aria-label={v('Ranges sub')}>
          {rows.map(({ entry, permille }) => (
            <li key={entry.market.symbol}>
              <Key variant="quiet" aria-pressed={chosen?.market.symbol === entry.market.symbol} onPress={() => onChoose(entry)}>
                <strong>{baseName(entry)}</strong>
                <span className="app-num">{num.marketPrice(entry.market, entry.ticker?.low24h)}</span>
                <span className="mk-dayrange" style={bar(`${permille / 10n}%`)} aria-hidden="true">
                  <i />
                </span>
                <span className="app-num">{num.marketPrice(entry.market, entry.ticker?.high24h)}</span>
              </Key>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function MovesPane({
  entries,
  chosen,
  facts,
  onChoose,
}: {
  entries: readonly Entry[];
  chosen: Entry | null;
  facts: ReadonlyMap<string, AssetFacts> | null;
  onChoose: (entry: Entry) => void;
}) {
  const { t } = marketsCopy.useCopy();
  const [slots, setSlots] = useState(9);
  const box = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    const read = () => {
      if (node.clientWidth > 0) setSlots(Math.max(6, Math.floor(node.clientWidth / STICK)));
    };
    read();
    return observeResize(node, read);
  }, []);
  const all = assetMoves(entries);
  const shown = fitMoves(all, slots);
  const breadth = breadthOf(entries);
  const largest = largestOf(shown.map((m) => m.entry.ticker?.changePct24h));
  const held = (base: string) => {
    const fact = facts?.get(base);
    return !!fact && ((dec(fact.spot) ?? 0n) !== 0n || fact.positions.length > 0);
  };
  return (
    <section className="mk-pane mk-moves" aria-labelledby="mk-moves" data-testid="mkt-board">
      <header className="mk-head">
        <h2 id="mk-moves" className="app-head">
          {t('Market moves')}
        </h2>
        <span className="mk-breadth">
          <span>{t('24h')}</span>
          <b data-trend="gain">▲ {t('Rising', { count: breadth.up })}</b>
          <b data-trend="loss">▼ {t('Falling', { count: breadth.down })}</b>
          {breadth.flat > 0 && <span>{t('Flat', { count: breadth.flat })}</span>}
          {breadth.unknown > 0 && <span>{t('Unavailable', { count: breadth.unknown })}</span>}
        </span>
      </header>
      {shown.length === 0 ? (
        <DayRanges entries={entries} chosen={chosen} onChoose={onChoose} quiet={t('No moves')} />
      ) : (
        <div className="mk-sky" ref={box} role="list" aria-label={t('Biggest 24h moves')}>
          {shown.map(({ base, entry, move }) => (
            <div role="listitem" key={base}>
              <Key
                variant="quiet"
                aria-pressed={chosen?.market.base === base}
                aria-label={
                  t('Move of {asset}', { asset: marketName(base), move: num.percent(entry.ticker?.changePct24h) }) +
                  (held(base) ? ', ' + t('Held in your account') : '')
                }
                data-trend={move > 0n ? 'gain' : move < 0n ? 'loss' : 'flat'}
                onPress={() => onChoose(entry)}
              >
                <span className="mk-stick" style={bar(barShare(entry.ticker?.changePct24h, largest))}>
                  <i />
                  <b>{num.percent(entry.ticker?.changePct24h)}</b>
                </span>
                <strong>{baseName(entry)}</strong>
                <small>{held(base) ? <i className="mk-dot" aria-hidden="true" /> : null}</small>
              </Key>
            </div>
          ))}
        </div>
      )}
      <footer className="mk-legend">
        {facts && facts.size > 0 ? (
          <span>
            <i className="mk-dot" aria-hidden="true" /> {t('Held in your account')}
          </span>
        ) : null}
        <span>{all.length > shown.length ? t('Largest moves', { count: all.length }) : t('Each coin once, its busiest market')}</span>
      </footer>
    </section>
  );
}

export function ImpactPane({
  account,
  facts,
  entries,
  onChoose,
  leads,
}: {
  account: MarketAccount;
  facts: ReadonlyMap<string, AssetFacts>;
  entries: readonly Entry[];
  onChoose: (entry: Entry) => void;
  leads: ReadonlyMap<string, Entry>;
}) {
  const { t } = marketsCopy.useCopy();
  const ranked = rankedImpact(facts);
  const top = ranked.slice(0, 5);
  const rest = ranked.slice(5);
  const largest = largestOf(top.map((f) => f.impact));
  const unpriced = [...facts.values()].filter((f) => f.impact === null).map((f) => f.asset);
  const total = sumOf([...facts.values()].filter((f) => f.impact !== null).map((f) => f.impact));
  if (account.state === 'guest' || account.hidden || (account.state !== 'reading' && ranked.length === 0))
    return <TradedPane entries={entries} onChoose={onChoose} />;
  return (
    <section className="mk-pane mk-impact" aria-labelledby="mk-impact">
      <header className="mk-head">
        <h2 id="mk-impact" className="app-head">
          {t('Your 24h impact')}
        </h2>
        {unpriced.length > 0 ? (
          <span className="mk-unpriced">
            <span aria-hidden="true">{t('Unpriced {count}', { count: unpriced.length })}</span>
            <span className="app-sr">{t('No 24h price: {assets}', { assets: unpriced.join(', ') })}</span>
          </span>
        ) : null}
        <b className="app-num" data-trend={trendOf(total)}>
          {total === null || !account.complete || (ranked.length === 0 && unpriced.length > 0) ? t('Not known') : num.moneyChange(total)}
        </b>
      </header>
      <ol className="mk-drivers">
        {top.map((fact) => {
          const lead = leads.get(fact.asset);
          const line = (
            <>
              <Coin asset={fact.asset} />
              <b>{fact.asset}</b>
              <span className="mk-meter" data-trend={trendOf(fact.impact)} style={bar(barShare(fact.impact, largest))}>
                <i />
              </span>
              <span className="app-num" data-trend={trendOf(fact.impact)}>
                {num.moneyChange(fact.impact)}
              </span>
            </>
          );
          return (
            <li key={fact.asset}>
              {lead ? (
                <Key variant="quiet" onPress={() => onChoose(lead)} aria-label={t('Show {asset}', { asset: fact.asset })}>
                  {line}
                </Key>
              ) : (
                <span>{line}</span>
              )}
            </li>
          );
        })}
      </ol>
      <footer className="mk-legend">
        {rest.length > 0 ? (
          <span className="mk-other">
            {t('Other assets', { count: rest.length })}
            <b className="app-num" data-trend={trendOf(sumOf(rest.map((f) => f.impact)))}>
              {num.moneyChange(sumOf(rest.map((f) => f.impact)))}
            </b>
          </span>
        ) : (
          <span>{t('Spot and positions together')}</span>
        )}
      </footer>
    </section>
  );
}

function TradedPane({ entries, onChoose }: { entries: readonly Entry[]; onChoose: (entry: Entry) => void }) {
  const { t } = marketsCopy.useCopy();
  const list = mostTraded(entries, 5);
  const largest = largestOf(list.map((e) => e.ticker?.quoteVolume24h));
  return (
    <section className="mk-pane mk-impact" aria-labelledby="mk-traded">
      <header className="mk-head">
        <h2 id="mk-traded" className="app-head">
          {t('Most traded')}
        </h2>
        <span className="mk-sub">{t('Volume 24h')}</span>
      </header>
      {list.length === 0 ? (
        <p className="mk-quiet">{t('No volume published')}</p>
      ) : (
        <ol className="mk-drivers">
          {list.map((entry) => (
            <li key={entry.market.symbol}>
              <Key variant="quiet" onPress={() => onChoose(entry)} aria-label={t('Show {asset}', { asset: baseName(entry) })}>
                <Coin asset={entry.market.base} />
                <b>{baseName(entry)}</b>
                <span className="mk-meter" style={bar(barShare(entry.ticker?.quoteVolume24h, largest))}>
                  <i />
                </span>
                <span className="app-num">{volumeText(entry.market, entry.ticker)}</span>
              </Key>
            </li>
          ))}
        </ol>
      )}
      <footer className="mk-legend">
        <span>{t('Each coin once, its busiest market')}</span>
      </footer>
    </section>
  );
}

export function RiskPane({
  account,
  entries,
  onChoose,
  leads,
}: {
  account: MarketAccount;
  entries: readonly Entry[];
  onChoose: (entry: Entry) => void;
  leads: ReadonlyMap<string, Entry>;
}) {
  const { t } = marketsCopy.useCopy();
  const nearest = nearestLiquidations(account.positions);
  const perps = new Map(entries.filter(isPerp).map((e) => [e.market.symbol, e]));
  if (account.state === 'guest' || account.hidden || nearest.length === 0) return <FundingPane entries={entries} onChoose={onChoose} />;
  const atRisk = sumOf(nearest.map((n) => n.position.margin));
  return (
    <section className="mk-pane mk-risk" aria-labelledby="mk-risk">
      <header className="mk-head">
        <h2 id="mk-risk" className="app-head">
          {t('Liquidation distance')}
        </h2>
        <a className="mk-sub" href="/trade/positions">
          {t('Positions')} ›
        </a>
      </header>
      <ol className="mk-drivers">
        {nearest.slice(0, 5).map(({ position, distance }) => {
          const coin = position.symbol.replace(/-PERP$/, '');
          const entry = perps.get(position.symbol) ?? leads.get(coin);
          const near = (dec(distance) ?? 10n ** 18n) < 10n ** 17n;
          const line = (
            <>
              <Coin asset={coin} />
              <b>{marketName(coin)}</b>
              <small data-trend={position.side === 'long' ? 'gain' : 'loss'}>
                {t(position.side === 'long' ? 'Long' : 'Short')} {num.times(position.leverageBps)}
              </small>
              <span className="mk-gap" data-near={near || undefined} style={bar(barShare(distance, 3n * 10n ** 17n))}>
                <i />
              </span>
              <span className="app-num" data-near={near || undefined}>
                {distance === null ? t('Not known') : num.share(distance)}
              </span>
            </>
          );
          return (
            <li key={position.symbol + position.side}>
              {entry ? (
                <Key variant="quiet" onPress={() => onChoose(entry)} aria-label={t('Show {asset}', { asset: marketName(position.symbol) })}>
                  {line}
                </Key>
              ) : (
                <span>{line}</span>
              )}
            </li>
          );
        })}
      </ol>
      <footer className="mk-legend">
        <span className="mk-other">
          {t('Margin in positions')}
          <b className="app-num">{atRisk === null ? t('Not known') : num.money(atRisk)}</b>
        </span>
      </footer>
    </section>
  );
}

function FundingPane({ entries, onChoose }: { entries: readonly Entry[]; onChoose: (entry: Entry) => void }) {
  const { t } = marketsCopy.useCopy();
  const list = fundingExtremes(entries, 5);
  const largest = largestOf(list.map((e) => e.perp?.funding1h));
  return (
    <section className="mk-pane mk-risk" aria-labelledby="mk-funding">
      <header className="mk-head">
        <h2 id="mk-funding" className="app-head">
          {t('Funding now')}
        </h2>
        <span className="mk-sub">{t('1h · a year at this rate')}</span>
      </header>
      {list.length === 0 ? (
        <p className="mk-quiet">{t('No funding rates published')}</p>
      ) : (
        <ol className="mk-drivers">
          {list.map((entry) => (
            <li key={entry.market.symbol}>
              <Key variant="quiet" onPress={() => onChoose(entry)} aria-label={t('Show {asset}', { asset: displayName(entry) })}>
                <Coin asset={entry.market.base} />
                <b>{baseName(entry)}</b>
                <span
                  className="mk-meter"
                  data-trend={trendOf(entry.perp?.funding1h)}
                  style={bar(barShare(entry.perp?.funding1h, largest))}
                >
                  <i />
                </span>
                <span className="app-num">
                  <Pct value={entry.perp?.funding1h} places={shortFundingPlaces(entry.perp?.funding1h)} />
                  <small>{num.percent(yearlyFunding(entry.perp?.funding1h))}</small>
                </span>
              </Key>
            </li>
          ))}
        </ol>
      )}
      <footer className="mk-legend">
        <span>{t('Longs pay shorts when positive')}</span>
      </footer>
    </section>
  );
}
