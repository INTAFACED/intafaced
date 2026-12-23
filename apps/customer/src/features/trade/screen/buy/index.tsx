import { useState } from 'react';
import { BuyCard, ORDERS_HREF } from './BuyCard';
import { buyCopy } from './copy';
import { coinOptions } from './order-plan';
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
import { VisitorPrice } from '../venue-trade/VisitorCoin';
import { useWhenSet } from '../../../../shared/outside';
import { useFormMarkets } from '../../../../data';
import { useAppProduct } from '@intafaced/ui/app';
import type { ScreenProps } from '../../../../app/screen-types';

function readSearch(search: string): { asset: string | null; side: 'buy' | 'sell' } {
  const query = new URLSearchParams(search);
  const asset = query.get('asset')?.trim().toUpperCase() ?? '';
  return { asset: /^[A-Z0-9]{1,12}$/.test(asset) ? asset : null, side: query.get('side') === 'sell' ? 'sell' : 'buy' };
}

export default function TradeBuyScreen({ search }: ScreenProps) {
  const { t } = buyCopy.useCopy();
  const { asset, side } = readSearch(search);
  const venue = useVenueMode();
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
  const first = form.markets.status === 'ready' ? (coinOptions(form.markets.data)[0]?.base ?? null) : null;
  // `pick` draws the card again, which would empty an amount typed before the busiest coin was known
  useWhenSet(visiting && picked === null ? lead : null, (base) => (base === first ? setPicked(base) : pick(base)));
  const card = (
    <BuyCard
      key={jump.turn}
      look="app"
      initialAsset={jump.asset}
      initialSide={side}
      onAssetChange={setPicked}
      onSideChange={setSide}
      lead={visiting ? lead : null}
    />
  );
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
            form={card}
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
        {visiting ? <VisitorPrice base={picked ?? first} /> : null}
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
