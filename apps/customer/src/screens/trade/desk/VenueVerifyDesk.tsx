import { useState } from 'react';
import { Button } from '@intafaced/ui/lit';
import { DecimalInput, DeskTemplate, TabPanel, Tabs } from '@intafaced/ui/lit/templates';
import { refusalCopy } from '../../../data';
import { type VenueUp } from '../../../features/trade/venue-api';
import { TestMark, VenueHeader } from '../../../features/trade/venue/VenueKit';
import { venueCopy } from '../../../features/trade/venue/venue-copy';
import { deskCopy } from './copy';
import { spotVenueCopy } from './venue-copy';
import type { VenueOrderType, VenueSide } from './venue-desk';
import { KYC_REQUIRED, useTradeAccess } from './venue-access';
import { VenueWalletRow } from './VenueAccountPanel';

/**
 * Why an unverified person's order button is off, with the way to Verify. `review`: a check holds the account, so the
 * note reads "under review" instead, never why, and offers nothing to verify (J-cex-spot-01 #2).
 */
export function VerifyNote({ review = false }: { review?: boolean }) {
  const { t } = spotVenueCopy.useCopy();
  if (review)
    return (
      <div data-testid="dk-note--bad" className="lt-callout lt-callout-bad" role="alert" data-access="review">
        <p className="lt-strong">{t('Under review')}</p>
        <p>{t('Under review body')}</p>
      </div>
    );
  const verify = refusalCopy(KYC_REQUIRED, {});
  return (
    <div data-testid="dk-note--bad" className="lt-callout lt-callout-bad" role="alert">
      <p className="lt-strong">{verify.title}</p>
      <p>{verify.body}</p>
      {verify.action ? (
        <a className="lt-link" href={verify.action.href}>
          {verify.action.label}
        </a>
      ) : null}
    </div>
  );
}

/** The spot desk for a person not verified for trading: every control, no venue figure, each order button off with Verify. */
export function VenueVerifyDesk({ status, symbol }: { status: VenueUp; symbol: string }) {
  const { t } = spotVenueCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const d = deskCopy.useCopy().t;
  const [type, setType] = useState<VenueOrderType>('limit');
  // A held account reads "under review" in place of the way to Verify; any other refused account is asked to verify.
  const access = useTradeAccess() === 'review' ? 'review' : 'verify';
  const [base = symbol, quote = ''] = symbol.split('-');
  const feeLine = v('Fee line spot', {
    symbol,
    maker: v('Not known'),
    taker: v('Not known'),
    builder: status.builder ? v('Fee bps', { bps: status.builder.feeBps }) : v('Builder fee blank spot'),
  });
  const account = (
    <section className="lt-panel" aria-label={t('Venue account')} data-testid="venue-account" data-access={access}>
      <h2 className="lt-panel-title">
        {t('Venue account')} <TestMark test={status.test} />
      </h2>
      <p className="lt-note">{t(access === 'review' ? 'Venue account review' : 'Venue account verify')}</p>
      <VenueWalletRow />
      <p className="lt-row">
        <Button tone="primary" disabled>
          {t('Deposit')}
        </Button>{' '}
        <Button tone="secondary" disabled>
          {t('Withdraw')}
        </Button>
      </p>
    </section>
  );
  const ticket = (
    <div data-testid="dk-order" className="lt-panel">
      <div className="lt-panel-head">
        <Tabs
          id="venue-type"
          label={t('Order type')}
          items={[
            { value: 'limit', label: d('Limit') },
            { value: 'market', label: d('Market') },
          ]}
          value={type}
          onChange={(value) => setType(value as VenueOrderType)}
        />
      </div>
      <TabPanel id="venue-type" value={type} current={type}>
        <div className="lt-stack">
          {(['buy', 'sell'] as const).map((side) => (
            <VerifySideForm key={side} side={side} type={type} base={base} quote={quote} review={access === 'review'} />
          ))}
        </div>
      </TabPanel>
    </div>
  );
  // Every control stays in reach: the order buttons are off with the way to Verify, so the desk is ready, not a gate.
  return (
    <div data-testid="if-desk" data-market={symbol} data-venue="on" data-access={access}>
      <DeskTemplate
        title={d('Spot desk')}
        mode="pro"
        state={{ kind: 'ready' }}
        instrument={null}
        arrangement={{ columns: [{ region: 'chart', width: 'minmax(0, 1fr)' }] }}
        chart={
          // The header heads the main column, not the instrument strip: no venue price was read for this person.
          <div className="lt-stack">
            <VenueHeader status={status} title={t('Spot on venue', { symbol })} feeLine={feeLine} />
            {account}
          </div>
        }
        ticket={ticket}
      />
    </div>
  );
}

function VerifySideForm({
  side,
  type,
  base,
  quote,
  review,
}: {
  side: VenueSide;
  type: VenueOrderType;
  base: string;
  quote: string;
  review: boolean;
}) {
  const d = deskCopy.useCopy().t;
  const [price, setPrice] = useState('');
  const [amount, setAmount] = useState('');
  return (
    <form
      data-testid="dk-form"
      className="lt-stack"
      data-side={side}
      aria-label={side === 'buy' ? d('Buy form', { asset: base }) : d('Sell form', { asset: base })}
      onSubmit={(event) => event.preventDefault()}
    >
      <DecimalInput
        label={d('Price')}
        value={type === 'limit' ? price : ''}
        onValueChange={setPrice}
        precision={VERIFY_PLACES}
        readOnly={type === 'market'}
        disabled={type === 'market'}
        unit={quote}
        placeholder={type === 'market' ? d('Market price word') : undefined}
        aria-label={d('Price')}
      />
      <DecimalInput
        label={d('Amount')}
        value={amount}
        onValueChange={setAmount}
        precision={VERIFY_PLACES}
        unit={base}
        placeholder="0"
        aria-label={d('Amount')}
      />
      <Button type="submit" tone={side === 'buy' ? 'up' : 'down'} block disabled aria-describedby={`dk-reason-${side}`}>
        {side === 'buy' ? d('Buy asset', { asset: base }) : d('Sell asset', { asset: base })}
      </Button>
      <div id={`dk-reason-${side}`} aria-live="polite">
        <VerifyNote review={review} />
      </div>
    </form>
  );
}

/** Places a typed figure keeps on the unverified desk, where the venue's own steps were not read. */
const VERIFY_PLACES = 8;
