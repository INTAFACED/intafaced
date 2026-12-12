import { useState } from 'react';
import { BuyCard, ORDERS_HREF } from './BuyCard';
import { buyCopy } from './copy';
import { VenueTradeRoom } from '../venue-trade/VenueTrade';
import { VenueReconnecting } from '../../venue-loading';
import { SheetState } from '../sheet-parts';
import { YourOrders } from './YourOrders';
import { EmailProofNotice } from '../../../account';
import { AppScope } from '../../../../shared/app-system';
import { useVenueMode } from '../../use-venue-mode';
import { TradePageHead } from '../sheet-page';
import type { ScreenProps } from '../../../../app/screen-types';

function readSearch(search: string): { asset: string | null; side: 'buy' | 'sell' } {
  const query = new URLSearchParams(search);
  const asset = query.get('asset')?.trim().toUpperCase() ?? '';
  return { asset: /^[A-Z0-9]{2,12}$/.test(asset) ? asset : null, side: query.get('side') === 'sell' ? 'sell' : 'buy' };
}

export default function TradeBuyScreen({ search }: ScreenProps) {
  const { t } = buyCopy.useCopy();
  const { asset, side: initialSide } = readSearch(search);
  const [side, setSide] = useState(initialSide);
  const venue = useVenueMode();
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
  if (venue.mode === 'on')
    return (
      <div data-testid="if-buy">
        <AppScope>
          <VenueTradeRoom mode={venue} tab={initialSide} asked={{ asset, from: null, to: null }} />
        </AppScope>
      </div>
    );
  if (venue.mode === 'checking')
    return (
      <div data-testid="if-buy">
        <AppScope>
          <SheetState kind="loading" rows={4} label={t('Trade')} />
          <VenueReconnecting mode={venue} />
        </AppScope>
      </div>
    );
  return (
    <div data-testid="if-buy">
      <AppScope>
        <TradePageHead
          testId="buy-hero"
          title={selling ? t('Sell crypto in a few steps') : t('Buy crypto in a few steps')}
          words={selling ? t('Sell crypto intro') : t('Buy crypto intro')}
          crumbs={crumbs}
          action={history}
        />
        <EmailProofNotice />
        <div data-testid="buy-desk" className="app-tradepage">
          <BuyCard look="app" initialAsset={asset} initialSide={initialSide} onAssetChange={undefined} onSideChange={setSide} />
          <div className="app-tradepage__side">
            <YourOrders />
          </div>
        </div>
      </AppScope>
    </div>
  );
}
