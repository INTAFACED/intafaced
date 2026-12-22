import { useId, useState } from 'react';
import { useAppProduct } from '@intafaced/ui/product';
import { createPortal } from 'react-dom';
import { Button, Checkbox, Select, formatAsOf } from '@intafaced/ui/lit';
import { DecimalInput, KeyValue } from '@intafaced/ui/lit/templates';
import { placesOf } from '../desk/text';
import { optionsCopy } from '../options/copy';
import { kvRows, useFigure } from '../options/shared';
import { compareDecimal } from '../../../../data/decimal';
import type { Side, TicketEntry } from '../options/model';
import { useOptionTicket, type TicketProps } from '../options/Ticket';
import type { ListedMarket, OptionQuote } from '../rooms/api';
import { Refusal } from '../rooms/RoomNotices';
import { fmtAmount, UNKNOWN } from '../rooms/ui';
import { DeskIcon } from './desk-icons';
import { deskOptionsCopy } from './options-copy';
import type { Leaving } from './leaving';
import { useContractName } from './options-state';
import { usePopover } from './popover';
import { isPrice, midPrice, stepPrice } from './price-step';

const quotedFor = (side: Side, quote: OptionQuote | undefined) => (side === 'buy' ? quote?.ask : quote?.bid);

export function switchSide(held: TicketEntry, side: Side, quote: OptionQuote | undefined): TicketEntry {
  const untouched = held.price === '' || compareDecimal(held.price, quotedFor(held.side, quote)) === 0;
  return { ...held, side, price: untouched ? (quotedFor(side, quote) ?? held.price) : held.price };
}

const stepFrom = (raw: string, step: string, dir: 1 | -1) => (isPrice(raw) ? stepPrice(raw, step, dir) : dir === 1 ? step : raw);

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
  leave: Leaving;
  quote: OptionQuote | undefined;
  layer: React.RefObject<HTMLDivElement | null>;
  close: () => void;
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
  const desktop = useAppProduct() === 'desktop';
  const [docked] = useState(() => (desktop ? overDockedTicket(layer.current) : undefined));
  const opens = t(side === 'buy' ? 'Buy to open' : 'Sell to open');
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
          style={{ ...docked, translate: `${moved.x}px ${moved.y}px` }}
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
          <h2 className="lo-ticket-title lo-option-title" title={market.symbol}>
            {desktop ? contractName(market) : opens}
          </h2>
          <div className="lo-option-contract">
            <span className="lo-option-contract-name" title={market.symbol}>
              {desktop ? opens : contractName(market)}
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
            <span data-testid="perps-option-paper-only">{t('Paper only')}</span>
            {market.contractSize ? (
              <span>{t('Per contract', { size: ticket.figure(`${fmtAmount(market.contractSize)} ${market.base}`) })}</span>
            ) : null}
            {ticket.review ? (
              <>
                <KeyValue rows={kvRows(ticket.rows)} />
                <span>{o(ticket.paper ? 'Paper cost note' : 'Cost note')}</span>
              </>
            ) : ticket.paperRows.length > 0 ? (
              <span data-testid="perps-option-buying-power">
                <KeyValue rows={kvRows(ticket.paperRows)} />
              </span>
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

const TICKET_PX = 320;

function overDockedTicket(room: HTMLElement | null): React.CSSProperties | undefined {
  const panel = room?.querySelector('.pd-panel[data-type="order-entry"]');
  if (!room || !panel) return undefined;
  const [within, at] = [room.getBoundingClientRect(), panel.getBoundingClientRect()];
  const pastEnd = getComputedStyle(room).direction === 'rtl' ? at.left - within.left : within.right - at.right;
  return {
    insetInlineStart: 'auto',
    insetInlineEnd: Math.max(4, pastEnd + (at.width - TICKET_PX) / 2),
    insetBlockStart: Math.max(4, at.top - within.top + 4),
  };
}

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

function focusOnOpen(el: HTMLElement | null) {
  el?.focus({ preventScroll: true });
}
