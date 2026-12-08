import { useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { localeDate } from '@intafaced/i18n/display';
import { Button, Checkbox, Select, formatAsOf } from '@intafaced/ui/lit';
import { DecimalInput, KeyValue } from '@intafaced/ui/lit/templates';
import { placesOf } from '../desk/text';
import { optionsCopy } from '../options/copy';
import { kvRows, useFigure } from '../options/shared';
import { compareDecimal } from '../../../data/decimal';
import type { Side } from '../options/model';
import { useOptionTicket, type TicketEntry, type TicketProps } from '../options/Ticket';
import type { ListedMarket, OptionQuote } from '../rooms/api';
import { Refusal } from '../rooms/RoomNotices';
import { fmtAmount, UNKNOWN } from '../rooms/ui';
import { DeskIcon } from './desk-icons';
import { deskOptionsCopy } from './options-copy';
import type { Leaving } from './leaving';
import { usePopover } from './popover';
import { isPrice, midPrice, stepPrice } from './price-step';

/** The contract as a person says it: "BTC 25 Dec 60,000 call". */
export function useContractName() {
  const { t } = optionsCopy.useCopy();
  return (market: ListedMarket) => {
    if (!market.strike || !market.expiryDatetime || !market.optionType) return market.symbol;
    const day = localeDate(new Date(market.expiryDatetime), { day: 'numeric', month: 'short', timeZone: 'UTC' });
    return `${market.base} ${day} ${fmtAmount(market.strike)} ${market.optionType === 'call' ? t('Call') : t('Put')}`;
  };
}

/** The contract's price for taking `side`: the ask to buy, the bid to sell. */
const quotedFor = (side: Side, quote: OptionQuote | undefined) => (side === 'buy' ? quote?.ask : quote?.bid);

/**
 * The entry on the other side, as the chain's Buy/Sell and the ticket's both switch it: a price left blank or at the
 * old side's quote moves to the new side's (the bid to sell, the ask to buy); a price the person typed stays.
 */
export function switchSide(held: TicketEntry, side: Side, quote: OptionQuote | undefined): TicketEntry {
  const untouched = held.price === '' || compareDecimal(held.price, quotedFor(held.side, quote)) === 0;
  return { ...held, side, price: untouched ? (quotedFor(side, quote) ?? held.price) : held.price };
}

/** One step of `step` up or down from what is typed; a blank or half-typed field steps up to one step, never below one. */
const stepFrom = (raw: string, step: string, dir: 1 | -1) => (isPrice(raw) ? stepPrice(raw, step, dir) : dir === 1 ? step : raw);

/**
 * The redesign's option ticket, over the desk: the contract picked in the chain, its order reviewed before it is sent
 * (`useOptionTicket`, the options room's own order). Size and price each step by the contract's own steps, and under
 * the price its quote: the mark (the middle of bid and ask) and the price on the side taken. Its top drags it; Escape or
 * its key closes it, and what was typed stays.
 */
export function OptionTicket({
  market,
  quote,
  layer,
  close,
  notice,
  leave,
  ...order
}: TicketProps & {
  market: ListedMarket;
  /** Its way out: while it leaves it stays drawn, inert, until its motion has played. */
  leave: Leaving;
  /** The contract's figures, when the service has any. */
  quote: OptionQuote | undefined;
  /** The room's root, which the ticket is drawn over. */
  layer: React.RefObject<HTMLDivElement | null>;
  close: () => void;
  /** What the last order came to. */
  notice: React.ReactNode;
}) {
  const { t } = deskOptionsCopy.useCopy();
  const { t: o } = optionsCopy.useCopy();
  const contractName = useContractName();
  const ticket = useOptionTicket({ market, ...order });
  const { side, size, price } = ticket.entry;
  const quoted = useFigure();
  const sideQuote = quotedFor(side, quote);
  const mark = quote?.bid && quote.ask ? midPrice(quote.bid, quote.ask) : null;
  const lot = market.precision.amount;
  const tick = market.precision.price;
  const [moved, setMoved] = useState({ x: 0, y: 0 });
  const [held, setHeld] = useState<{ x: number; y: number } | null>(null);
  const { id } = usePopover(!leave.leaving, close);
  const field = useId();
  if (!layer.current) return null;
  const premium = ticket.premium ? ticket.figure(`${fmtAmount(ticket.premium.amount)} ${ticket.premium.asset}`) : UNKNOWN;
  return createPortal(
    <div className="rd pdo-layer">
      <div className="lo-root">
        <div
          id={id}
          className="lo-panel lo-menu lo-ticket lo-option-ticket"
          role="dialog"
          aria-label={o('Order ticket')}
          tabIndex={-1}
          data-side={side}
          data-testid="perps-option-ticket"
          ref={leave.leaving ? leave.ref : focusOnOpen}
          {...leave.marks}
          style={{ translate: `${moved.x}px ${moved.y}px` }}
        >
          <div
            className="lo-ticket-top"
            title={t('Move ticket')}
            onPointerDown={(e) => {
              if (e.button !== 0 || (e.target as Element).closest('button')) return;
              e.currentTarget.setPointerCapture?.(e.pointerId);
              setHeld({ x: e.clientX - moved.x, y: e.clientY - moved.y });
            }}
            onPointerMove={(e) => held && setMoved({ x: e.clientX - held.x, y: e.clientY - held.y })}
            onPointerUp={() => setHeld(null)}
            onPointerCancel={() => setHeld(null)}
          >
            <span className="lo-ico lo-drag" aria-hidden="true">
              <DeskIcon name="drag" />
            </span>
            <Button tone="bare" className="lo-close" aria-label={t('Close ticket')} onClick={close}>
              <DeskIcon name="close" />
            </Button>
          </div>
          <h2 className="lo-ticket-title lo-option-title">{t(side === 'buy' ? 'Buy to open' : 'Sell to open')}</h2>
          <div className="lo-option-contract">
            <span className="lo-option-contract-name" title={market.symbol}>
              {contractName(market)}
            </span>
            <span className="lo-option-contract-last">{market.paper ? ticket.figure(o('Paper')) : o('Live')}</span>
          </div>
          <div className="lo-seg" role="group" aria-label={o('Buy or sell')}>
            {(['buy', 'sell'] as const).map((one) => (
              <Button
                key={one}
                tone="bare"
                className={one === side ? 'lo-seg-btn is-active' : 'lo-seg-btn'}
                aria-pressed={one === side}
                onClick={() => {
                  const next = switchSide(ticket.entry, one, quote);
                  ticket.setSide(next.side);
                  ticket.setPrice(next.price);
                }}
              >
                {one === 'buy' ? o('Buy') : o('Sell')}
              </Button>
            ))}
          </div>
          <div className="lo-ticket-fields">
            <div className="lo-row">
              <span className="lo-row-label">{t('Order type')}</span>
              <span className="lo-select-wrap">
                <Select label={t('Order type')} title={o('Limit only')} options={[o('Limit')]} value={o('Limit')} />
                <span className="lo-select-chev">
                  <DeskIcon name="chevron" />
                </span>
              </span>
            </div>
            <div className="lo-row lo-ticket-qty">
              <label className="lo-row-label" htmlFor={`${field}-size`}>
                {o('Size in contracts')}
              </label>
              <span className="lo-stepper">
                <DecimalInput
                  id={`${field}-size`}
                  className="lo-input lo-qty-input"
                  precision={placesOf(lot)}
                  tick={lot}
                  value={size}
                  onValueChange={ticket.setSize}
                />
                <Steps
                  up={t('More contracts', { step: ticket.figure(lot) })}
                  down={t('Fewer contracts', { step: ticket.figure(lot) })}
                  step={(dir) => ticket.setSize(stepFrom(size, lot, dir))}
                />
              </span>
            </div>
            {ticket.block ? (
              <p className="lo-option-notice" role="status">
                {ticket.block}
              </p>
            ) : null}
            <div className="lo-row lo-ticket-price">
              <label className="lo-row-label" htmlFor={`${field}-price`}>
                {o('Limit price')}
              </label>
              <span className="lo-stepper">
                <DecimalInput
                  id={`${field}-price`}
                  className="lo-input lo-price-input"
                  precision={placesOf(tick)}
                  tick={tick}
                  value={price}
                  onValueChange={ticket.setPrice}
                />
                <Steps
                  up={t('Higher price', { step: ticket.figure(tick) })}
                  down={t('Lower price', { step: ticket.figure(tick) })}
                  step={(dir) => ticket.setPrice(stepFrom(price, tick, dir))}
                />
              </span>
            </div>
            <div className="lo-quote" data-testid="perps-option-quote">
              {t(side === 'buy' ? 'Mark and ask' : 'Mark and bid', {
                mark: quoted(fmtAmount(mark), quote?.test),
                price: quoted(fmtAmount(sideQuote), quote?.test),
              })}
            </div>
            {quote?.quoteSource && sideQuote ? <QuoteAge source={quote.quoteSource} /> : null}
            <div className="lo-row">
              <span className="lo-row-label">{o('Time in force')}</span>
              <span className="lo-select-wrap">
                <Select
                  label={o('Time in force')}
                  value={ticket.tif}
                  options={[
                    { value: 'GTC', label: o('Good till cancelled') },
                    { value: 'IOC', label: o('Fill now or cancel') },
                    { value: 'FOK', label: o('Fill all or cancel') },
                  ]}
                  onChange={(next) => ticket.setTif(next as typeof ticket.tif)}
                />
                <span className="lo-select-chev">
                  <DeskIcon name="chevron" />
                </span>
              </span>
            </div>
            <Checkbox
              checked={ticket.postOnly}
              onCheckedChange={ticket.setPostOnly}
              disabled={ticket.tif !== 'GTC'}
              title={o('Post only hint')}
            >
              {o('Post only')}
            </Checkbox>
            {ticket.failure ? <Refusal words={ticket.failure} size="inline" /> : null}
            {notice}
          </div>
          <div className="lo-est">
            <span className="lo-est-label">{t(ticket.direction === 'receive' ? 'You receive' : 'You pay')}</span>
            <strong className="lo-est-value lt-num">{premium}</strong>
          </div>
          <div className="lo-option-est-meta">
            {/* No live venue adapter builds an option order yet (`liveOptionsOrders` is false in the policy's own
                schema), so every ticket says so, on a live contract too. */}
            <span data-testid="perps-option-paper-only">{t('Paper only')}</span>
            {market.contractSize ? (
              <span>{t('Per contract', { size: ticket.figure(`${fmtAmount(market.contractSize)} ${market.base}`) })}</span>
            ) : null}
            {ticket.review ? (
              <>
                <KeyValue rows={kvRows(ticket.rows)} />
                <span>{o(ticket.paperNothingHeld ? 'Paper cost note' : 'Cost note')}</span>
              </>
            ) : null}
          </div>
          <div className="lo-ticket-actions">
            <Button tone="bare" className="lo-btn" onClick={close}>
              {o('Cancel')}
            </Button>
            {ticket.review ? (
              <Button
                tone="bare"
                className="lo-btn lo-btn-primary"
                busy={order.writer.busy}
                disabled={ticket.block !== null}
                onClick={() => ticket.setOpen(true)}
              >
                {o('Place order')}
              </Button>
            ) : (
              <Button
                tone="bare"
                className="lo-btn lo-btn-primary"
                busy={ticket.reviewing}
                disabled={ticket.block !== null}
                onClick={() => void ticket.startReview()}
              >
                {o('Review order')}
              </Button>
            )}
          </div>
        </div>
      </div>
      {ticket.confirm}
    </div>,
    layer.current,
  );
}

/**
 * When the outside quote under the price was read, beside the price a paper order fills at; a last good read standing
 * in for a failed one says so.
 */
function QuoteAge({ source }: { source: NonNullable<OptionQuote['quoteSource']> }) {
  const { t } = deskOptionsCopy.useCopy();
  const time = formatAsOf(Date.parse(source.at), { now: Date.now() });
  if (!time) return null;
  return (
    <div className="lo-quote" data-testid="perps-option-quote-age" data-stale={source.stale || undefined}>
      <time dateTime={source.at}>{t(source.stale ? 'Quote stale' : 'Quote read', { source: source.name, time })}</time>
    </div>
  );
}

/** A field's + and − keys, stacked at its end as the redesign draws them. */
function Steps({ up, down, step }: { up: string; down: string; step: (dir: 1 | -1) => void }) {
  return (
    <span className="lo-stepper-btns">
      <Button tone="bare" className="lo-step-btn" aria-label={up} title={up} onClick={() => step(1)}>
        +
      </Button>
      <Button tone="bare" className="lo-step-btn" aria-label={down} title={down} onClick={() => step(-1)}>
        −
      </Button>
    </span>
  );
}

/** The keyboard goes in as it opens. */
function focusOnOpen(el: HTMLElement | null) {
  el?.focus({ preventScroll: true });
}
