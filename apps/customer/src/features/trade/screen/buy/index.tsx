// volt-room: /trade/buy
import { useState } from 'react';
import { BuyCard, ORDERS_HREF } from './BuyCard';
import { buyCopy } from './copy';
import { YourOrders } from './YourOrders';
import { EmailProofNotice } from '../../../account';
import { AppScope } from '../../../../shared/app-system';
import { TradePageHead } from '../sheet-page';
import type { ScreenProps } from '../../../../app/screen-types';

function readSearch(search: string): { asset: string | null; side: 'buy' | 'sell' } {
  const query = new URLSearchParams(search);
  const asset = query.get('asset')?.trim().toUpperCase() ?? '';
  return { asset: /^[A-Z0-9]{2,12}$/.test(asset) ? asset : null, side: query.get('side') === 'sell' ? 'sell' : 'buy' };
}

/** Buy and sell in the APP system's Trade sheet (families/money.md, "Trade sheet"): the sheet beside Your orders. */
export default function TradeBuyScreen({ search }: ScreenProps) {
  const { t } = buyCopy.useCopy();
  const { asset, side: initialSide } = readSearch(search);
  const [side, setSide] = useState(initialSide);
  const selling = side === 'sell';
  return (
    <div data-testid="if-buy">
      <AppScope>
        <TradePageHead
          testId="buy-hero"
          title={selling ? t('Sell crypto in a few steps') : t('Buy crypto in a few steps')}
          words={selling ? t('Sell crypto intro') : t('Buy crypto intro')}
          crumbs={
            <nav data-testid="buy-crumbs" className="app-tradepage__crumbs" aria-label={selling ? t('Sell crypto') : t('Buy crypto')}>
              <a className="app-link" href="/trade">
                {t('Trade')}
              </a>
              <span aria-hidden="true">›</span>
              <span aria-current="page">{selling ? t('Sell crypto') : t('Buy crypto')}</span>
            </nav>
          }
          action={
            <a data-testid="buy-crumbs__history" className="app-link" href={ORDERS_HREF}>
              {t('Order history')}
            </a>
          }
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
