import { useState, type Dispatch, type SetStateAction } from 'react';
import { Button, formatAsOf } from '@intafaced/ui/lit';
import { Dialog, KeyValue } from '@intafaced/ui/lit/templates';
import { UNKNOWN, fmtAmount, type Loadable } from '../rooms/ui';
import type { ListedMarket, OptionsPolicy } from '../rooms/api';
import { roomWords, type Words } from '../rooms/refusals';
import { useNow } from '../rooms/read';
import type { RoomWriter } from '../rooms/write';
import { draftSchema, type Draft, type Preview } from '../../trade-api';
import { useDeskApi, useRefreshPrivate } from '../desk/data';
import type { OptionTimeInForce } from '@intafaced/contracts/desk-settings-preferences';
import { optionsCopy } from './copy';
import { isComplete, isOpen } from './ChainTab';
import { BLANK_ENTRY, paperUse, ticketBlock, ticketCost, timeLeft, type PaperUse, type Side, type TicketEntry } from './model';
import { usePaperOptionsAccount } from './data';
import { kvRows, useFigure } from './shared';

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
  startTif?: OptionTimeInForce;
}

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
  const edit = JSON.stringify([symbol, side, size, price, tif, postOnly]);
  const [edited, setEdited] = useState(edit);
  if (edited !== edit) {
    setEdited(edit);
    setReview(null);
    setFailure(null);
  }
  const [tifSeen, setTifSeen] = useState(tif);
  if (tifSeen !== tif) {
    setTifSeen(tif);
    if (tif !== 'GTC') setPostOnly(false);
  }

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
                use: paper ? paperMoney(paper.use) : UNKNOWN,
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
