import { useEffect, useId, useState, type Dispatch, type SetStateAction } from 'react';
import { Button, Segmented, Switch, formatAsOf } from '@intafaced/ui/lit';
import { DecimalInput, Dialog, KeyValue } from '@intafaced/ui/lit/templates';
import { dec, fmtAmount, type Loadable } from '../rooms/ui';
import type { ListedMarket, OptionsPolicy } from '../rooms/api';
import { roomWords, type Words } from '../rooms/refusals';
import { Refusal } from '../rooms/RoomNotices';
import { useNow } from '../rooms/read';
import type { RoomWriter } from '../rooms/write';
import { draftSchema, type Draft, type Preview } from '../../../features/trade/trade-api';
import { useDeskApi, useRefreshPrivate } from '../desk/data';
import { placesOf } from '../desk/text';
import type { OptionTimeInForce } from '@intafaced/contracts/desk-settings-preferences';
import { optionsCopy } from './copy';
import { isComplete, isOpen } from './ChainTab';
import { paperUse, ticketBlock, ticketCost, timeLeft, type PaperUse, type Side } from './model';
import { usePaperOptionsAccount } from './data';
import { kvRows, PickField, useFigure } from './shared';

/** What the person typed for the contract; a room that draws its payoff from the same numbers holds it (`entry`). */
export interface TicketEntry {
  side: Side;
  size: string;
  price: string;
}
export const BLANK_ENTRY: TicketEntry = { side: 'buy', size: '', price: '' };
interface Review {
  draft: Draft;
  preview: Preview;
}

export interface TicketProps {
  market: ListedMarket | null;
  hasContracts?: boolean;
  policy: Loadable<OptionsPolicy>;
  writer: RoomWriter;
  entry?: readonly [TicketEntry, Dispatch<SetStateAction<TicketEntry>>];
  /** The time in force an order starts on: the one the account's order defaults name. */
  startTif?: OptionTimeInForce;
}

/** An option order from what is typed to what is sent, for every room that draws a ticket: its blocks, its cost, its review. */
export function useOptionTicket({ market, hasContracts = true, policy, writer, entry, startTif = 'GTC' }: TicketProps) {
  const { t } = optionsCopy.useCopy();
  const now = useNow(30_000);
  const api = useDeskApi();
  const refresh = useRefreshPrivate();
  const own = useState(BLANK_ENTRY);
  const [{ side, size, price }, setEntry] = entry ?? own;
  const figureOf = useFigure();
  const figure = (text: string) => figureOf(text, market?.paper);
  const setSide = (next: Side) => setEntry((held) => ({ ...held, side: next }));
  const setSize = (next: string) => setEntry((held) => ({ ...held, size: next }));
  const setPrice = (next: string) => setEntry((held) => ({ ...held, price: next }));
  const [chosenTif, setTif] = useState<OptionTimeInForce | null>(null);
  const tif = chosenTif ?? startTif;
  const [postOnly, setPostOnly] = useState(false);
  const [review, setReview] = useState<Review | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [failure, setFailure] = useState<Words | null>(null);
  const [open, setOpen] = useState(false);

  const symbol = market?.symbol ?? null;
  // Any edit, or another contract, makes the reviewed numbers stale: review again, and the next send is a new intent with a new id.
  useEffect(() => {
    setReview(null);
    setFailure(null);
  }, [symbol, side, size, price, tif, postOnly]);
  useEffect(() => {
    if (tif !== 'GTC') setPostOnly(false);
  }, [tif]);

  const allowed = policy.status === 'ready' ? policy.data.allowed : null;
  const block = ticketBlock({
    signedIn: writer.signedIn,
    pending: writer.note.state !== 'none',
    contract: market
      ? {
          paper: market.paper,
          open: isOpen(market),
          complete: isComplete(market),
          tick: market.precision.price,
          lot: market.precision.amount,
        }
      : null,
    allowed: allowed ? { options: allowed.optionsOrders, paper: allowed.paperOptionsOrders, live: allowed.liveOptionsOrders } : null,
    size,
    price,
  });
  // A paper contract is bought from the paper options balance (svc-trade `paper-options.ts`): a buy holds its cost while
  // it is open, so one above the buying power is refused before it is sent, and a blank starting amount refuses them all.
  const isPaper = Boolean(market?.paper);
  const paperRead = usePaperOptionsAccount(isPaper && writer.signedIn);
  const paperAccount = isPaper && paperRead.status === 'ready' ? paperRead.data : null;
  const paper: PaperUse | null =
    market && paperAccount
      ? paperUse({ buyingPower: paperAccount.buyingPower, side, price, size, contractSize: market.contractSize ?? '' })
      : null;
  const paperBlock =
    !isPaper || block
      ? null
      : paperRead.status === 'refused' && paperRead.code === 'trade.paper_options_balance_unset'
        ? 'paperUnset'
        : paper?.short
          ? 'paperShort'
          : null;

  const cost = (preview: Preview | null) =>
    market && market.strike && market.optionType
      ? ticketCost({
          side,
          right: market.optionType,
          strike: market.strike,
          price,
          size,
          contractSize: market.contractSize ?? '',
          base: market.base,
          quote: market.quote,
          settle: market.settle,
          fee: preview && preview.feeAsset === market.quote ? preview.estimatedFee : null,
        })
      : null;

  async function startReview() {
    if (!market || block || paperBlock) return;
    setReviewing(true);
    setFailure(null);
    const draft: Draft = {
      symbol: market.symbol,
      side,
      type: 'limit',
      amount: size,
      price,
      timeInForce: tif,
      postOnly,
      clientOrderId: `opt:${crypto.randomUUID()}`,
    };
    const parsed = draftSchema.safeParse(draft);
    if (!parsed.success) setFailure({ title: t('Check the order'), body: parsed.error.issues.map((i) => i.message).join(' ') });
    else {
      const result = await api.preview(parsed.data);
      if (!result.ok) setFailure(roomWords({ reason: result.reason, message: result.message, code: result.code }));
      else if (!result.data.orderable || result.data.refusals.length > 0) {
        const first = result.data.refusals[0];
        setFailure(roomWords({ code: first?.code, message: result.data.refusals.map((r) => r.message).join(' ') }));
      } else setReview({ draft: parsed.data, preview: result.data });
    }
    setReviewing(false);
  }

  async function place() {
    if (!review) return;
    const { draft, preview } = review;
    setOpen(false);
    const outcome = await writer.run({
      kind: 'place',
      id: draft.clientOrderId,
      symbol: draft.symbol,
      call: async () => {
        const result = await api.place(draft, preview);
        if (!result.ok && result.reason === 'changed') {
          setReview({ draft, preview: result.preview });
          return { ok: false as const, reason: 'aborted' as const, message: t('Numbers changed') };
        }
        return result;
      },
    });
    if (outcome.kind === 'done') {
      setReview(null);
      setSize('');
      refresh();
    }
  }

  const quote = market?.quote ?? '';
  const reviewCost = review ? cost(review.preview) : null;
  const money = (a: { amount: string; asset: string }) => figure(`${fmtAmount(a.amount, { places: 8 })} ${a.asset}`);
  const paperAsset = paperAccount?.asset ?? quote;
  const paperMoney = (amount: string) => figure(`${fmtAmount(amount, { places: 8 })} ${paperAsset}`);
  // A paper order is held against the paper balance, never a real one; its rows say what it does to that balance.
  const paperRows = paper
    ? [
        { label: t('Paper buying power'), value: paperMoney(paper.buyingPower) },
        { label: t('Paper order uses'), value: paperMoney(paper.use) },
        { label: t('Paper buying power after'), value: paperMoney(paper.after) },
        { label: side === 'buy' ? t('Paper total cost') : t('Paper total received'), value: paperMoney(paper.total) },
      ]
    : [];
  const rows = reviewCost
    ? isPaper
      ? [
          { label: reviewCost.direction === 'pay' ? t('Premium you pay') : t('Premium you receive'), value: money(reviewCost.premium) },
          ...paperRows,
        ]
      : [
          { label: reviewCost.direction === 'pay' ? t('Premium you pay') : t('Premium you receive'), value: money(reviewCost.premium) },
          { label: t('Collateral held, estimate'), value: reviewCost.collateral ? money(reviewCost.collateral) : t('None for a buy') },
          { label: t('Fee, estimate'), value: reviewCost.fee ? figure(`${fmtAmount(reviewCost.fee, { places: 8 })} ${quote}`) : null },
          {
            label: t('Held by the service'),
            value:
              review?.preview.holdAmount && review.preview.holdAsset
                ? figure(`${fmtAmount(review.preview.holdAmount, { places: 8 })} ${review.preview.holdAsset}`)
                : null,
          },
          { label: t('Total to commit'), value: money(reviewCost.total) },
        ]
    : [];
  const expiryAt = market?.expiryDatetime ? Date.parse(market.expiryDatetime) : Number.NaN;
  const expiresText = Number.isNaN(expiryAt)
    ? (market?.expiryDatetime ?? null)
    : `${formatAsOf(expiryAt, { now })} ${timeLeft(market?.expiryDatetime, now) ? t('in {time}', { time: timeLeft(market?.expiryDatetime, now)! }) : t('Expired')}`;

  const shown = block ?? paperBlock;
  const words = shown ? (shown === 'noContract' && !hasContracts ? t('No contracts listed') : t(`Block ${shown}`)) : null;
  return {
    entry: { side, size, price },
    setSide,
    setSize,
    setPrice,
    tif,
    setTif,
    postOnly,
    setPostOnly,
    figure,
    expiresText,
    block: words,
    failure,
    review: review && reviewCost ? review : null,
    reviewing,
    startReview,
    rows,
    premium: cost(null)?.premium ?? null,
    direction: cost(null)?.direction ?? null,
    paper: isPaper,
    paperRows,
    open,
    setOpen,
    confirm:
      open && review && reviewCost ? (
        <Dialog alert title={t('Confirm order title')} closeLabel={t('Close')} onClose={() => setOpen(false)}>
          <form
            className="lt-stack"
            onSubmit={(event) => {
              event.preventDefault();
              void place();
            }}
          >
            <p className="lt-hint">
              {t(isPaper ? 'Confirm paper body' : 'Confirm order body', {
                side: side === 'buy' ? t('Buy') : t('Sell'),
                size: figure(fmtAmount(review.draft.amount, { places: 8 })),
                contract: review.draft.symbol,
                price: figure(`${fmtAmount(review.draft.price ?? null, { places: 8 })} ${quote}`),
                total: money(reviewCost.total),
                kind: market?.paper ? t('Paper') : t('Live'),
                use: paper ? paperMoney(paper.use) : '—',
              })}
            </p>
            <KeyValue rows={kvRows(rows)} />
            <div className="lt-toolbar">
              <Button onClick={() => setOpen(false)}>{t('Go back')}</Button>
              <Button type="submit" tone={side === 'buy' ? 'up' : 'down'} autoFocus>
                {t('Place order')}
              </Button>
            </div>
          </form>
        </Dialog>
      ) : null,
  };
}

export function Ticket(props: TicketProps) {
  const { market, hasContracts = true, writer } = props;
  const { t } = optionsCopy.useCopy();
  const postOnlyId = useId();
  const ticket = useOptionTicket(props);
  const { setSide, setSize, setPrice, tif, setTif, postOnly, setPostOnly, figure, expiresText, block, failure, review } = ticket;
  const { side, size, price } = ticket.entry;
  const quote = market?.quote ?? '';

  return (
    <section aria-label={t('Order ticket')} className="flex flex-col gap-3 rounded-sm border border-line bg-panel p-4">
      <h2 className="m-0 text-md font-medium text-fg">{t('Order ticket')}</h2>
      {market ? (
        <KeyValue
          rows={kvRows([
            { label: t('Contract'), value: market.symbol, mono: true },
            { label: t('Call or put'), value: market.optionType ? (market.optionType === 'call' ? t('Call') : t('Put')) : null },
            { label: t('Strike'), value: market.strike ? figure(fmtAmount(market.strike, { places: 8 })) : null },
            { label: t('Expires'), value: expiresText },
            { label: t('Settles in'), value: market.settle },
            { label: t('Kind'), value: market.paper ? t('Paper') : t('Live') },
          ])}
        />
      ) : (
        <p className="lt-hint">{hasContracts ? t('Pick a contract') : t('No contracts listed')}</p>
      )}

      <Segmented<Side>
        label={t('Buy or sell')}
        value={side}
        onChange={setSide}
        options={[
          { value: 'buy', label: t('Buy') },
          { value: 'sell', label: t('Sell') },
        ]}
      />
      <p className="lt-hint">{t('Limit only')}</p>

      <DecimalInput
        label={t('Size in contracts')}
        hint={market ? t('Step {step}', { step: figure(market.precision.amount) }) : undefined}
        precision={market ? placesOf(market.precision.amount) : 8}
        value={size}
        onValueChange={setSize}
        disabled={!market}
      />
      <DecimalInput
        label={t('Limit price')}
        hint={market ? t('Step {step}', { step: figure(market.precision.price) }) : undefined}
        precision={market ? placesOf(market.precision.price) : 8}
        value={price}
        onValueChange={setPrice}
        unit={quote || undefined}
        disabled={!market}
      />
      <PickField<OptionTimeInForce>
        label={t('Time in force')}
        size="sm"
        value={tif}
        options={[
          { value: 'GTC', label: t('Good till cancelled') },
          { value: 'IOC', label: t('Fill now or cancel') },
          { value: 'FOK', label: t('Fill all or cancel') },
        ]}
        onChange={setTif}
      />
      <div className="lt-field">
        <span className="flex items-center justify-between gap-2">
          <span id={`${postOnlyId}-label`}>{t('Post only')}</span>
          <Switch
            label={t('Post only')}
            aria-describedby={`${postOnlyId}-hint`}
            checked={postOnly}
            onChange={setPostOnly}
            disabled={tif !== 'GTC'}
          />
        </span>
        <small id={`${postOnlyId}-hint`}>{tif !== 'GTC' ? t('Post only needs good till cancelled') : t('Post only hint')}</small>
      </div>

      {block ? (
        <p role="status" className="m-0 text-sm text-warn">
          {block}
        </p>
      ) : null}
      {failure ? <Refusal words={failure} size="inline" /> : null}

      {review ? (
        <div className="lt-stack">
          <h3 className="m-0 text-base font-medium text-fg">{t('Cost before you confirm')}</h3>
          <KeyValue rows={kvRows(ticket.rows)} />
          <p className="lt-hint">{ticket.paper ? t('Paper cost note') : t('Cost note')}</p>
        </div>
      ) : null}

      {review ? (
        <Button
          tone={side === 'buy' ? 'up' : 'down'}
          block
          busy={writer.busy}
          disabled={block !== null}
          onClick={() => ticket.setOpen(true)}
        >
          {t('Place order')}
        </Button>
      ) : (
        <Button block busy={ticket.reviewing} disabled={block !== null} onClick={() => void ticket.startReview()}>
          {t('Review order')}
        </Button>
      )}

      {ticket.confirm}
    </section>
  );
}
