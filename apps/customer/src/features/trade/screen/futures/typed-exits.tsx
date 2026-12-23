import { useState } from 'react';
import { Sheet } from '@intafaced/ui/lit/templates';
import type { DeskAsk } from '../../../../shared/desk-ask';
import { useWhenSet } from '../../../../shared/outside';
import { PracticeMark } from '../../../../shared/PracticeMark';
import { uiCopy } from '../../../../shared/ui-copy';
import { heldRowId, useCloseMany, type HeldRow } from '../../positions/close-many';
import { positionsCopy } from '../../positions/positions-copy';
import type { VenueFill, VenueMarket, VenueOrder, VenuePosition, VenueUp } from '../../venue-api';
import { deskName } from '../../venue/desk-name';
import { TypedLine, useKeyboardRest } from '../../venue/keyboard-start';
import { useVenueAccount, useVenueActions, type RunAction } from '../../venue/VenueKit';
import { CancelAsked, type CancelAsk } from '../desk/CancelAsked';
import { BreakevenAnswer } from './BreakevenAnswer';
import { BreakevenReview } from './BreakevenReview';
import { reverseWorstPrice } from './close-prices';
import { exitLinesCopy } from './exit-lines-copy';
import { useBreakeven } from './use-breakeven';
import { ProtectDialog, ReverseDialog } from './VenueProtect';
import { stopKindOn } from './venue-protect-logic';
import { waitsToOpen } from './waiting-orders';
import { OrdersThatStay } from './WaitingOrdersRow';

/** "stop to entry", alone or behind "half off": the desk's own break-even, with its review and its answer in one window. */
export function BreakevenTyped({
  symbol,
  closes,
  markets,
  owner,
  run,
  closeSlippageBps,
  onDone,
  onClose,
}: {
  symbol: string;
  closes: number | undefined;
  markets: readonly VenueMarket[];
  owner: string;
  run: RunAction;
  closeSlippageBps: number | null;
  onDone: () => void;
  onClose: () => void;
}) {
  const { t } = exitLinesCopy.useCopy();
  const { t: ui, languageFor } = uiCopy.useCopy();
  const breakeven = useBreakeven(owner, onDone, undefined, (one) => markets.find((market) => market.symbol === one), {
    run,
    closeSlippageBps,
  });
  const { review } = breakeven;
  const rest = useKeyboardRest();
  const [asked] = useState({ symbol, closes });
  const open = () => breakeven.run(asked.symbol, 'typed', asked.closes);
  useWhenSet(asked, open);
  const note = breakeven.noteAt('typed', symbol);
  if (review.shown) return <BreakevenReview review={{ ...review, close: () => (review.close(), onClose()) }} shown={review.shown} />;
  const sending = review.stage === 'sending';
  return (
    <Sheet
      open
      title={t(closes === undefined ? 'Breakeven review title' : 'Half review title', {
        symbol: deskName(symbol),
        part: String(closes ?? ''),
      })}
      mark={<PracticeMark />}
      onClose={onClose}
      closeLabel={ui('closeDialog')}
      closeLang={languageFor('closeDialog')}
      testId="breakeven-typed"
    >
      <section className="lt-stack" {...rest}>
        {note ? (
          <BreakevenAnswer note={note} openOrders={null} again={open} />
        ) : (
          <p className="lt-quiet" role={review.problem ? 'alert' : 'status'}>
            {review.problem ?? t(sending ? 'Typed sending' : 'Typed reading')}
          </p>
        )}
      </section>
    </Sheet>
  );
}

/** "flip eth": the desk's own reverse, which then offers the new position its stop. */
export function FlipTyped({
  position,
  live,
  market,
  status,
  owner,
  run,
  fills,
  resting,
  onDone,
  onClose,
}: {
  position: VenuePosition;
  live: VenuePosition | null;
  market: VenueMarket;
  status: VenueUp;
  owner: string;
  run: RunAction;
  fills: readonly VenueFill[] | null;
  resting: readonly VenueOrder[] | null;
  onDone: () => void;
  onClose: () => void;
}) {
  const [stopFor, setStopFor] = useState<VenuePosition | null>(null);
  if (stopFor)
    return (
      <ProtectDialog
        market={market}
        position={live}
        side={stopFor.side}
        owner={owner}
        venueName={status.venue.displayName}
        run={run}
        onClose={onClose}
        fills={fills}
        resting={resting}
        initialKind={stopKindOn(market)}
      />
    );
  return (
    <ReverseDialog
      snapshot={position}
      live={live}
      market={market}
      owner={owner}
      run={run}
      together={status.reversesTogether ?? (status.ordersPerAction ?? 1) >= 2}
      worstPrice={(now) => reverseWorstPrice(now, market.tickSize, status.closeSlippageBps ?? null)}
      onDone={onDone}
      onClose={onClose}
      onSetStop={setStopFor}
    />
  );
}

/** What was last read of the positions. When nothing was, the closing reads them itself and says so if it can't. */
const heldOn = (venue: HeldRow['venue'], positions: readonly VenuePosition[] | null): readonly HeldRow[] =>
  positions === null ? [] : positions.map((position) => ({ venue, position }));

/** "close everything except btc": the desk's own closing of many, for exactly the positions that were named when it was typed. */
export function CloseManyTyped({
  ask,
  perps,
  status,
  owner,
  onClose,
}: {
  ask: Extract<DeskAsk, { kind: 'close-many' }>;
  perps: readonly VenueMarket[];
  status: VenueUp;
  owner: string;
  onClose: () => void;
}) {
  const { t } = positionsCopy.useCopy();
  const { t: ui, languageFor } = uiCopy.useCopy();
  const account = useVenueAccount(owner, { positions: true });
  const { run } = useVenueActions(owner);
  const venue = { id: status.venue.id, name: status.venue.displayName };
  const [cancelling, setCancelling] = useState<{ asked: CancelAsk; market: VenueMarket } | null>(null);
  const { data: orders, failure: ordersUnread } = account.openOrders;
  const marketOf = (symbol: string) => perps.find((market) => market.symbol === symbol);
  const opensAgain = orders?.value.filter((order) => waitsToOpen(order) && marketOf(order.symbol) && !ask.spares.includes(order.symbol));
  const coinsOf = [...new Set(opensAgain?.map((order) => deskName(marketOf(order.symbol)!.baseAsset)))].join(', ');
  const cancelThose = (ids: readonly string[]) => {
    const market = opensAgain?.[0] && marketOf(opensAgain[0].symbol);
    if (market) setCancelling({ asked: { kind: 'cancel', name: coinsOf, ids }, market });
  };
  const title = t(ask.keeps === null ? 'closeAllTitle' : 'closeSomeTitle');
  const rest = useKeyboardRest();
  const closes = useCloseMany({
    owner,
    run,
    deskVenueId: venue.id,
    venues: [venue],
    held: heldOn(venue, account.positions.data?.value ?? null),
    marketOf: (_venueId, symbol) => marketOf(symbol),
    builder: status.builder,
    closeSlippageBps: status.closeSlippageBps ?? null,
    words: {
      title,
      lead: ask.keeps === null ? t('closeAllLead') : t('closeSomeLead', { keeps: ask.keeps }),
      confirm: (count) => t('closeAllConfirm', { count: String(count) }),
      back: t('closeAllCancel'),
      none: t('closeAllNone'),
      approve: (on, fee) => t('closeAllApprove', { venue: on.name, fee }),
    },
    testId: 'typed-close-many',
    stays: {
      reading: orders === null,
      says:
        opensAgain || ordersUnread ? (
          <OrdersThatStay orders={opensAgain ?? null} coins={coinsOf} onCancel={(status.cancelsPerAction ?? 0) < 1 ? null : cancelThose} />
        ) : null,
    },
    onDone: account.reload,
  });
  useWhenSet(ask, ({ legs }) => closes.open(legs.map((leg) => heldRowId({ venue, position: leg }))));
  const [reviewed, setReviewed] = useState(false);
  if (closes.reviewing && !reviewed) setReviewed(true);
  const wavedAway = reviewed && !closes.reviewing && closes.stage === 'idle' && !closes.answering;
  useWhenSet(wavedAway ? true : null, onClose);
  if (closes.reviewing)
    return (
      <>
        {closes.view}
        {cancelling ? (
          <TypedLine.Provider value={false}>
            <CancelAsked
              status={status}
              market={cancelling.market}
              markets={perps}
              owner={owner}
              run={run}
              account={account}
              asked={cancelling.asked}
              onClose={() => setCancelling(null)}
            />
          </TypedLine.Provider>
        ) : null}
      </>
    );
  return (
    <Sheet
      open
      title={title}
      mark={<PracticeMark />}
      onClose={onClose}
      closeLabel={ui('closeDialog')}
      closeLang={languageFor('closeDialog')}
      testId="typed-close-many"
    >
      <section className="lt-stack" {...rest}>
        {closes.view}
      </section>
    </Sheet>
  );
}
