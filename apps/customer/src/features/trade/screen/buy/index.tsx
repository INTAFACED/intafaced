import { useState } from 'react';
import { BuyCard, ORDERS_HREF } from './BuyCard';
import { buyCopy } from './copy';
import { VenueTradeChecking, VenueTradeRoom } from '../venue-trade/VenueTrade';
import { YourOrders } from './YourOrders';
import { BuyPrices } from './BuyPrices';
import { EmailProofNotice } from '../../../account';
import { AppScope } from '../../../../shared/app-system';
import { useVenueMode } from '../../use-venue-mode';
import { SheetStateFrame } from './BuyTicket';
import { DeskPage, TradePageHead } from '../sheet-page';
import { venueTradeCopy } from '../venue-trade/copy';
import { useBusiestCoin, VisitorAside, VisitorDesk } from '../venue-trade/VisitorDesk';
import { useWhenSet } from '../../../../shared/outside';
import { useFormMarkets, useMarketCatalogue } from '../../../../data';
import { isHiddenPath } from '../../../../app/feature-registry';
import { navigate } from '../../../../app/location';
import { useAppProduct } from '@intafaced/ui/app';
import type { ScreenProps } from '../../../../app/screen-types';

function readSearch(search: string): { asset: string | null; side: 'buy' | 'sell' } {
  const query = new URLSearchParams(search);
  const asset = query.get('asset')?.trim().toUpperCase() ?? '';
  return { asset: /^[A-Z0-9]{2,12}$/.test(asset) ? asset : null, side: query.get('side') === 'sell' ? 'sell' : 'buy' };
}

/** The futures desk of a coin that trades here only as a future, which no Buy form can price. Null while the lists load, or when spot has it. */
function onlyFuturesDesk({ markets, perpetuals }: ReturnType<typeof useMarketCatalogue>, asset: string): string | null {
  if (perpetuals.status !== 'ready' || (markets.status !== 'ready' && markets.status !== 'empty')) return null;
  const open = (m: { base: string; orderable: boolean }) => m.orderable && m.base.toUpperCase() === asset;
  if (markets.status === 'ready' && markets.data.some(open)) return null;
  const perpetual = perpetuals.data.find(open);
  return perpetual && !isHiddenPath('/trade/futures') ? `/trade/futures/${encodeURIComponent(perpetual.symbol)}` : null;
}

export default function TradeBuyScreen({ search }: ScreenProps) {
  const { t } = buyCopy.useCopy();
  const { asset, side } = readSearch(search);
  const venue = useVenueMode();
  const catalogue = useMarketCatalogue();
  const desk = asset === null ? null : onlyFuturesDesk(catalogue, asset);
  useWhenSet(desk, (to) => navigate(to, true));
  if (asset === null && new URLSearchParams(search).has('asset'))
    return (
      <AppScope>
        <SheetStateFrame
          head={t('Trade')}
          kind="empty"
          title={t('No coins title')}
          action={{ label: t('Go to Markets'), href: '/trade' }}
        />
      </AppScope>
    );
  if (desk) return null;
  if (venue.mode === 'off') return <FormPage asset={asset} initialSide={side} />;
  return (
    <div data-testid="if-buy">
      <AppScope>
        {venue.mode === 'on' ? (
          <VenueTradeRoom mode={venue} tab={side} asked={{ asset, from: null, to: null }} />
        ) : (
          <VenueTradeChecking mode={venue} />
        )}
      </AppScope>
    </div>
  );
}

function FormPage({ asset, initialSide }: { asset: string | null; initialSide: 'buy' | 'sell' }) {
  const { t } = buyCopy.useCopy();
  const vt = venueTradeCopy.useCopy().t;
  const [side, setSide] = useState(initialSide);
  const [jump, setJump] = useState({ asset, turn: 0 });
  const [picked, setPicked] = useState(asset);
  const form = useFormMarkets();
  const visiting = form.venue;
  const desktop = useAppProduct() === 'desktop';
  const selling = side === 'sell';
  const crumbs = (
    <nav data-testid="buy-crumbs" className="app-tradepage__crumbs" aria-label={selling ? t('Sell crypto') : t('Buy crypto')}>
      <a className="app-link" href="/trade">
        {t('Trade')}
      </a>
      <span aria-hidden="true">›</span>
      <span aria-current="page">{selling ? t('Sell crypto') : t('Buy crypto')}</span>
    </nav>
  );
  const history = (
    <a data-testid="buy-crumbs__history" className="app-link" href={ORDERS_HREF}>
      {t('Order history')}
    </a>
  );
  const words = visiting ? vt('Visitor words') : selling ? t('Sell crypto intro') : t('Buy crypto intro');
  const pick = (base: string) => {
    setPicked(base);
    setJump((now) => ({ asset: base, turn: now.turn + 1 }));
  };
  const lead = useBusiestCoin(form);
  useWhenSet(desktop && visiting && picked === null ? lead : null, pick);
  const card = <BuyCard look="app" initialAsset={asset} initialSide={initialSide} onAssetChange={undefined} onSideChange={setSide} />;
  if (desktop)
    return (
      <div data-testid="if-buy">
        <AppScope>
          <DeskPage
            testId="buy-hero"
            title={selling ? t('Sell crypto in a few steps') : t('Buy crypto in a few steps')}
            words={words}
            crumbs={crumbs}
            action={history}
            label={selling ? t('Sell crypto') : t('Buy crypto')}
            formLabel={t('Trade')}
            form={
              <BuyCard
                key={jump.turn}
                look="app"
                initialAsset={jump.asset}
                initialSide={side}
                onAssetChange={setPicked}
                onSideChange={setSide}
                lead={visiting ? lead : null}
              />
            }
            aside={visiting ? <VisitorAside chosen={picked} side={side} /> : undefined}
          >
            <EmailProofNotice />
            <YourOrders />
            {visiting ? (
              <VisitorDesk chosen={picked} onPick={pick} verb={side} />
            ) : (
              <BuyPrices chosen={picked} selling={selling} onPick={pick} />
            )}
          </DeskPage>
        </AppScope>
      </div>
    );
  return (
    <div data-testid="if-buy">
      <AppScope>
        <TradePageHead
          testId="buy-hero"
          title={selling ? t('Sell crypto in a few steps') : t('Buy crypto in a few steps')}
          words={words}
          crumbs={crumbs}
          action={history}
        />
        <EmailProofNotice />
        <div data-testid="buy-desk" className="app-tradepage">
          {card}
          <div className="app-tradepage__side">
            <YourOrders />
          </div>
        </div>
      </AppScope>
    </div>
  );
}
