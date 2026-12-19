import { useMemo } from 'react';
import { ChevronDown } from 'lucide-react';
import { AssetIcon, Menu } from '@intafaced/ui/lit';
import { fmtAmount, fmtPct, fmtPrice, UNKNOWN, useVenueTickers, venuePrices } from '../../../../../data';
import { dec, str, times } from '../../../../../data/decimal';
import { useNow } from '../../../../../shared/outside';
import { leverageTimes, type VenueMarket } from '../../../venue-api';
import { useVenueAccount } from '../../../venue/VenueKit';
import { useVenueTape } from '../../../venue/live-reads';
import { DESK_TAPE_ROWS } from '../../desk/VenueMarketData';
import { countdown } from '../../futures/ContractStrip';
import { useBalance } from '../../futures/desk-view';
import { majorsFirst } from '../markets-logic';
import { Change, Result } from '../wings/parts';
import { Held } from '../wings/StartWing';
import { wingsCopy } from '../wings/wings-copy';

export function MarketStrip({
  market,
  perps,
  owner,
  choose,
  layer,
}: {
  market: VenueMarket;
  perps: readonly VenueMarket[];
  owner: string | null;
  choose: (symbol: string) => void;
  layer: React.RefObject<HTMLElement | null>;
}) {
  const { t } = wingsCopy.useCopy();
  const tickers = useVenueTickers();
  const prices = useMemo(() => venuePrices(tickers), [tickers]);
  const ticker = prices.status === 'ready' ? prices.data[market.symbol] : undefined;
  const tape = useVenueTape(market.symbol, DESK_TAPE_ROWS);
  const now = useNow(1_000);
  const funding = market.funding.known ? market.funding.value : null;
  const left = funding ? countdown(funding.nextFundingAt, now) : null;
  const mark = market.mark.known ? market.mark.value : null;
  const index = market.index?.known ? market.index.value : null;
  const last = tape.data === null ? (ticker?.last ?? null) : (tape.data.value[0]?.price ?? null);
  const price = (value: string | null) => fmtPrice(value, market.tickSize);
  const interest = market.openInterest?.known ? dec(market.openInterest.value.size) : null;
  const marked = dec(mark);
  const compact = (value: string | null) => fmtAmount(value, { places: 2, compact: true });
  return (
    <section className="dz-strip" aria-label={t('Market strip', { symbol: market.symbol })} data-testid="perps-market-strip">
      <Menu
        tone="bare"
        size="sm"
        align="start"
        className="dz-symbol"
        testId="perps-strip-markets"
        container={layer}
        look={{ list: 'cc-interval-menu', item: 'cc-interval-option' }}
        triggerLabel={t('Search key')}
        label={
          <>
            <AssetIcon asset={market.baseAsset} size="sm" aria-hidden="true" />
            <strong data-testid="perps-strip-symbol">{market.symbol}</strong>
            {market.maxLeverageBps === null ? null : <span className="dz-tag">{leverageTimes(market.maxLeverageBps)}×</span>}
            <ChevronDown aria-hidden="true" />
          </>
        }
        items={majorsFirst(perps).map((one) => ({
          key: one.symbol,
          testId: `perps-strip-market-${one.symbol}`,
          label: one.symbol,
          hint: one.mark.known ? fmtPrice(one.mark.value, one.tickSize) : UNKNOWN,
          chosen: one.symbol === market.symbol,
          onSelect: () => choose(one.symbol),
        }))}
      />
      <strong className="dz-last lt-num" data-testid="perps-strip-last">
        {price(last)}
      </strong>
      <dl className="dz-figures">
        <Cell name={t('Change')}>
          <span data-testid="perps-strip-change">
            <Change ratio={ticker?.changePct24h ?? null} />
          </span>
        </Cell>
        <Cell name={t('Mark')} unpublished={mark === null}>
          <span data-testid="perps-strip-mark" data-value={mark ?? undefined}>
            {price(mark)}
          </span>
        </Cell>
        <Cell name={t('Index')} unpublished={index === null}>
          {price(index)}
        </Cell>
        <Cell name={left === null ? t('Funding') : t('Funding next', { time: left })} unpublished={funding === null}>
          <span data-testid="perps-strip-funding" data-rate={funding?.rate}>
            {fmtPct(funding?.rate ?? null, { places: 4 })}
          </span>
        </Cell>
        <Cell name={t('Open interest')} wide>
          {compact(interest === null || marked === null ? null : str(times(interest, marked)))}
        </Cell>
        <Cell name={t('Volume')} wide>
          {compact(ticker?.quoteVolume24h ?? null)}
        </Cell>
        <Cell name={t('Range')} wide>
          {ticker?.low24h && ticker.high24h ? `${price(ticker.low24h)} – ${price(ticker.high24h)}` : UNKNOWN}
        </Cell>
      </dl>
      {owner ? <OwnPosition owner={owner} market={market} /> : null}
    </section>
  );
}

function Cell({
  name,
  unpublished = false,
  wide = false,
  children,
}: {
  name: string;
  unpublished?: boolean;
  wide?: boolean;
  children: React.ReactNode;
}) {
  const { t } = wingsCopy.useCopy();
  return (
    <div data-wide={wide ? '' : undefined}>
      <dt>{name}</dt>
      <dd className="lt-num">
        {children}
        {unpublished ? <span className="lit-sr"> {t('Not published')}</span> : null}
      </dd>
    </div>
  );
}

function OwnPosition({ owner, market }: { owner: string; market: VenueMarket }) {
  const { t } = wingsCopy.useCopy();
  const shown = useBalance();
  const account = useVenueAccount(owner, { positions: true });
  const position = account.positions.data?.value.find((one) => one.symbol === market.symbol) ?? null;
  if (!position) return null;
  return (
    <p className="dz-own" data-testid="perps-strip-position">
      <span className="wg-quiet">{t('Your position')}</span>
      <Held position={position} size={shown(fmtAmount(position.size))} />
      <span>{shown(t('At entry', { price: fmtPrice(position.entryPrice, market.tickSize) }))}</span>
      <b className="lt-num">
        <Result value={position.unrealisedPnl} />
      </b>
    </p>
  );
}
