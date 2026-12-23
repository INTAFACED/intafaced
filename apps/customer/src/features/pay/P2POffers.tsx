import { useRef, useState, type ReactNode } from 'react';
import type { ApiResult } from '../../shared/api';
import { useResource } from '../../shared/resource';
import { useFocusOn } from '../../shared/focus-on';
import { useJournalRestore } from '../../shared/journal-restore';
import { useLifetime } from '../../shared/lifetime';
import { Icon, Key, Note, PanelKeys, PLine, StatusWord } from '@intafaced/ui/app';
import { AppFailure, AppState, DetailLines, ExactAmount, SellerFigures } from './p2p-app/parts';
import type { PersonalPayApi } from './pay-api';
import type { BoardQuery, Offer, OfferPage } from './schemas';
import { payCopy, PayCopy, payRefusal } from './copy';
import { offerCopy } from './p2p-offer-copy';
import { shortReference } from '../../shared/reference';
import { MutationResult, PayAmount, PayDetails, ReviewedAction, Status } from './volt/parts';
import { TakeOfferPanel } from './personal/P2PDepth';
import { TraderName, TraderSummary, useTraders, type TraderRecords } from './personal/Trader';
import { isOwnOffer } from './personal/p2p-model';
import { p2pDepth } from './personal/p2p-depth-copy';
import { OfferSettlement } from './personal/Settlement';
import { settlementCopy } from './personal/settlement-copy';
import { closeRefusal } from './personal/p2p-my-ads';
import { myAdsCopy } from './personal/p2p-my-ads-copy';
import { OfferSharing } from './personal/p2p-share';

const offerMethods = (offer: Offer) =>
  offer.methods.flatMap((method) =>
    typeof method === 'string'
      ? [method]
      : method && typeof method === 'object' && 'id' in method && typeof method.id === 'string'
        ? [method.id]
        : [],
  );
const settlementRow = (offer: Offer): [string, ReactNode][] =>
  offer.nonInstantMethods?.length ? [[settlementCopy.t('label'), <OfferSettlement offer={offer} label={(methodId) => methodId} />]] : [];
function OfferLimits({ offer }: { offer: Offer }) {
  return (
    <span>
      <ExactAmount value={offer.minAmount} unit={offer.asset} /> – <ExactAmount value={offer.maxAmount} unit={offer.asset} />
    </span>
  );
}
function OfferPrice({ offer }: { offer: Offer }) {
  const { Copy, t } = offerCopy.useCopy();
  return (
    <span className="app-p2p-price" data-testid="p2p-offer-price">
      {offer.priceType === 'float' ? (
        <>
          <span className="app-label app-t2">
            <Copy k="referenceFactor" />
          </span>
          <ExactAmount value={offer.price} unit={t('multiplier')} />
          {offer.referencePrice ? (
            <>
              {offer.resolvedPrice ? (
                <span data-testid="p2p-offer-resolved-price">
                  <Copy k="resolvedPrice" /> <ExactAmount value={offer.resolvedPrice} unit={`${offer.fiatCurrency} / ${offer.asset}`} />
                </span>
              ) : null}
              <span className="app-label app-t2">
                <Copy k="referencePrice" /> <ExactAmount value={offer.referencePrice} unit={`${offer.fiatCurrency} / ${offer.asset}`} />
              </span>
            </>
          ) : offer.referencePrice === null ? (
            <span className="app-label app-t2" data-testid="p2p-offer-needs-feed">
              <Copy k="needsFeed" params={{ fiat: offer.fiatCurrency, asset: offer.asset }} />
            </span>
          ) : (
            <span className="app-label app-t2">
              <Copy k="unresolvedPrice" params={{ fiat: offer.fiatCurrency, asset: offer.asset }} />
            </span>
          )}
        </>
      ) : (
        <>
          <ExactAmount value={offer.price} unit={`${offer.fiatCurrency} / ${offer.asset}`} />
          <span className="app-label app-t2">{t('fixed')}</span>
        </>
      )}
    </span>
  );
}
function OfferSide({ offer, own }: { offer: Offer; own: boolean }) {
  const { t } = p2pDepth.useCopy();
  const key = own ? (offer.side === 'sell' ? 'ownSell' : 'ownBuy') : offer.side === 'sell' ? 'sideBuyFrom' : 'sideSellTo';
  return <>{t(key, { asset: offer.asset })}</>;
}
const offerTone = (status: string) => (status === 'active' ? 'live' : status === 'paused' ? 'waiting' : 'plain');
export const BOARD_PAGE = 50;
export const FIAT_AMOUNT = /^\d{1,18}(\.\d{1,18})?$/;

export function BoardPages({
  pay,
  first,
  query,
  traderIds = () => [],
  end,
  children,
}: {
  pay: PersonalPayApi;
  first: OfferPage;
  query: BoardQuery & { makerId?: string };
  traderIds?: (rows: Offer[]) => string[];
  end?: string;
  children: (rows: Offer[], traders: TraderRecords) => ReactNode;
}) {
  const { t } = offerCopy.useCopy();
  const [rows, setRows] = useState<Offer[]>(first.offers);
  const [cursor, setCursor] = useState(first.nextCursor);
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState<Extract<ApiResult<unknown>, { ok: false }> | null>(null);
  const inflight = useRef<AbortController | null>(null);
  useLifetime(() => inflight.current?.abort());
  const more = async () => {
    if (!cursor) return;
    inflight.current?.abort();
    const controller = (inflight.current = new AbortController());
    setLoading(true);
    setFailure(null);
    const result = await pay.offerPage({ ...query, limit: BOARD_PAGE, cursor }, controller.signal);
    if (controller.signal.aborted) return;
    setLoading(false);
    if (!result.ok) return setFailure(result);
    setRows((current) => {
      const seen = new Set(current.map((row) => row.id));
      return [...current, ...result.data.offers.filter((row) => !seen.has(row.id))];
    });
    setCursor(result.data.nextCursor);
  };
  const traders = useTraders(pay, traderIds(rows));
  return (
    <>
      {children(rows, traders)}
      {failure ? <AppFailure result={failure} retry={more} /> : null}
      {cursor ? (
        <PanelKeys>
          <Key variant="line" onClick={more} disabled={loading}>
            {loading ? t('loadingMore') : t('showMore')}
          </Key>
        </PanelKeys>
      ) : rows.length > 0 && end ? (
        <PLine>{end}</PLine>
      ) : null}
    </>
  );
}

export function OfferInspector({
  pay,
  userId,
  offerId,
  onMarketChange,
  current,
  close,
}: {
  pay: PersonalPayApi;
  userId: string | null;
  offerId: string;
  onMarketChange: () => void;
  current: () => boolean;
  close: () => void;
}) {
  const { Copy, t } = offerCopy.useCopy();
  const query = useResource((signal) => pay.offer(offerId, signal), `pay:offer:${userId}:${offerId}`);
  const key = `${userId}:offer:${offerId}`;
  const heading = useFocusOn<HTMLHeadingElement>(1);
  const attempt = useRef<object | null>(null);
  const mounted = useLifetime(() => {
    attempt.current = null;
  });
  const recordVersion = useRef(0);
  const recordId = recordVersion.current;
  const [, notify] = useState(0);
  const [recovery, setRecovery] = useState<ApiResult<Offer> | null>(null);
  const [actionResult, setActionResult] = useState<ApiResult<Offer> | null>(null);
  const [busy, setBusy] = useState(false);
  const [arrival, setArrival] = useState(0);
  const frameCurrent = () => mounted.current && current();
  const refresh = () => {
    recordVersion.current++;
    query.reload();
  };
  const locked = Boolean(pay.guard.status(key));
  const knownReply = pay.guard.knownCleanup(key);
  useJournalRestore(pay.guard, key);
  const originalHeading = useFocusOn<HTMLHeadingElement>(arrival, { unlessDialog: true });
  const outcome = (result: ApiResult<Offer>) => {
    if (!frameCurrent() || (!result.ok && result.reason === 'aborted')) return;
    setActionResult(result);
    notify((value) => value + 1);
    if (pay.guard.status(key)) setArrival((value) => value + 1);
    if (result.ok || pay.guard.status(key)) onMarketChange();
    refresh();
  };
  async function checkOriginal() {
    if (attempt.current || !frameCurrent()) return;
    const active = {};
    attempt.current = active;
    setBusy(true);
    const known = pay.guard.knownProof(key);
    if (known) {
      const cleared = await pay.guard.cleanupKnown(key, frameCurrent, known);
      if (!frameCurrent() || attempt.current !== active) return;
      attempt.current = null;
      setBusy(false);
      if (cleared) {
        if (actionResult) setRecovery(actionResult);
        refresh();
      } else
        setRecovery(
          payRefusal('deviceRecoveryStorageIsUnavailableEnableSession', {
            code: 'pay.recovery_journal_unavailable',
            reason: 'not_supported',
          }),
        );
      notify((value) => value + 1);
      return;
    }
    const result = await pay.reconcileOffer(offerId, frameCurrent);
    if (!frameCurrent() || attempt.current !== active) return;
    attempt.current = null;
    setBusy(false);
    setRecovery(result);
    notify((value) => value + 1);
    refresh();
  }
  return (
    <section className="app-p2p-offer" aria-label={t('current')}>
      <div className="app-p2p-offer__top">
        <Key variant="quiet" onClick={close}>
          <Icon name="back" small />
          {t('backOwn')}
        </Key>
        <h3 className="app-label app-t2" tabIndex={-1} ref={heading}>
          <span lang="zxx" title={offerId}>
            {shortReference(offerId)}
          </span>
        </h3>
      </div>
      {!locked && <MutationResult result={actionResult} title={t('current')} />}
      {locked && (
        <section aria-label={knownReply ? t('replyRetained') : payCopy.t('originalOfferActionIsUnresolved')}>
          <h3 className="app-head" tabIndex={-1} ref={originalHeading}>
            {knownReply ? t('replyRetained') : payCopy.t('originalOfferActionIsUnresolved')}
          </h3>
          <PLine>
            <Copy k={knownReply ? 'replyRetainedBody' : 'originalBody'} />
          </PLine>
          <p className="app-pline" lang="zxx">
            {pay.guard
              .references(key)
              .filter((ref) => ['pause', 'resume', 'close'].includes(ref))
              .join(', ')}
          </p>
          {pay.guard.problem(key) && (
            <Note name={payCopy.t('recoveryStorageTitle')} sub={<PayCopy k="deviceRecoveryStorageIsUnavailableEnableSession" />} />
          )}
          <MutationResult result={actionResult} title={t('current')} />
          <PanelKeys>
            <Key variant="line" disabled={busy} onClick={() => void checkOriginal()}>
              {pay.guard.knownCleanup(key) ? payCopy.t('retryLocalCleanup') : payCopy.t('checkOriginalOfferAction')}
            </Key>
          </PanelKeys>
          <MutationResult result={recovery} title={t('current')} />
        </section>
      )}
      {query.resource.status === 'failed' && (
        <PLine>
          <Copy k="unavailableBody" />
        </PLine>
      )}
      <AppState resource={query.resource} retry={refresh}>
        {(offer) => (
          <CurrentOffer
            key={`${offer.id}:${recordId}`}
            pay={pay}
            offer={offer}
            userId={userId}
            locked={locked}
            current={() => frameCurrent() && recordVersion.current === recordId}
            recoveryCurrent={frameCurrent}
            outcome={outcome}
          />
        )}
      </AppState>
      <PanelKeys>
        <Key variant="quiet" onClick={refresh}>
          <Copy k="refresh" />
        </Key>
      </PanelKeys>
    </section>
  );
}
function CurrentOffer({
  pay,
  offer,
  userId,
  locked,
  current,
  recoveryCurrent,
  outcome,
}: {
  pay: PersonalPayApi;
  offer: Offer;
  userId: string | null;
  locked: boolean;
  current: () => boolean;
  recoveryCurrent: () => boolean;
  outcome: (result: ApiResult<Offer>) => void;
}) {
  const { t } = offerCopy.useCopy();
  const myAds = myAdsCopy.useCopy();
  const own = isOwnOffer(offer, userId);
  const traders = useTraders(pay, own ? [] : [offer.makerId]);
  const record = traders[offer.makerId.toLowerCase()];
  const review = (
    <div>
      <OfferPrice offer={offer} />
      <PayDetails
        values={[
          [payCopy.t('offer'), <span lang="zxx">{offer.id}</span>],
          [payCopy.t('makerAsset'), `${p2pDepth.t('yourOffer')} · ${offer.asset}`],
          [payCopy.t('makerSide'), <OfferSide offer={offer} own={own} />],
          [payCopy.t('currentState'), <Status value={offer.status} />],
          [payCopy.t('assetLimits'), <OfferLimits offer={offer} />],
          [
            payCopy.t('remainingQuantity'),
            <PayAmount value={offer.remainingAmount} unit={offer.asset} label={payCopy.t('remainingQuantity')} />,
          ],
          [payCopy.t('agreedPaymentMethods'), <span lang="zxx">{offerMethods(offer).join(', ')}</span>],
          ...settlementRow(offer),
          [t('terms'), offer.terms ? <span lang="und">{offer.terms}</span> : payCopy.t('noTermsSupplied')],
        ]}
      />
    </div>
  );
  async function perform(action: 'pause' | 'resume' | 'close', reviewCurrent: () => boolean) {
    const result = closeRefusal(
      await pay.manageOffer(offer.id, action, {
        expected: offer,
        current: () => current() && reviewCurrent(),
        recoveryCurrent,
      }),
      myAds.t,
    );
    outcome(result);
    return result;
  }
  return (
    <div className="app-p2p-offer__body">
      <div className="app-p2p-offer__head">
        <span className="app-head">
          <OfferSide offer={offer} own={own} />
          {own ? <> · {p2pDepth.t('yourOffer')}</> : null}
        </span>
        <StatusWord tone={offerTone(offer.status)}>
          <span lang="zxx">{offer.status.replaceAll('_', ' ')}</span>
        </StatusWord>
      </div>
      {own ? null : <SellerFigures record={record} />}
      {own && offer.status === 'paused' ? <PauseReason offer={offer} /> : null}
      <OfferPrice offer={offer} />
      <DetailLines
        values={[
          [payCopy.t('assetLimits'), <OfferLimits offer={offer} />],
          [payCopy.t('remainingQuantity'), <ExactAmount value={offer.remainingAmount} unit={offer.asset} />],
          [
            payCopy.t('agreedPaymentMethods'),
            offerMethods(offer).length ? <span lang="zxx">{offerMethods(offer).join(', ')}</span> : payCopy.t('noUsableMethodsDeclared'),
          ],
          ...settlementRow(offer),
          [t('terms'), offer.terms ? <span lang="und">{offer.terms}</span> : payCopy.t('noTermsSupplied')],
          own
            ? [p2pDepth.t('yourOffer'), <OfferSide offer={offer} own />]
            : [
                p2pDepth.t('traderLabel'),
                <span className="app-table__two">
                  <TraderName record={record} />
                  <TraderSummary record={record} plain />
                </span>,
              ],
        ]}
      />
      {own ? (
        offer.status !== 'closed' &&
        !locked && (
          <div className="app-p2p-actions">
            <ReviewedAction
              title={offer.status === 'active' ? payCopy.t('pauseOffer') : payCopy.t('resumeOffer')}
              description={payCopy.t('theServiceChecksThatYouOwnThis')}
              review={review}
              perform={(reviewCurrent) => perform(offer.status === 'active' ? 'pause' : 'resume', reviewCurrent)}
            />
            <ReviewedAction
              title={payCopy.t('closeOffer')}
              description={payCopy.t('closeThisOfferToNewOrdersExisting')}
              review={review}
              perform={(reviewCurrent) => perform('close', reviewCurrent)}
            />
            <OfferSharing pay={pay} offer={offer} onChanged={(updated) => outcome({ ok: true, data: updated })} />
          </div>
        )
      ) : offer.status === 'active' ? (
        <TakeOfferPanel offer={offer} pay={pay} userId={userId} />
      ) : null}
    </div>
  );
}

function PauseReason({ offer }: { offer: Offer }) {
  const { t } = offerCopy.useCopy();
  if (offer.pauseReason === 'price_out_of_range') {
    return (
      <p className="lt-hint" data-testid="pause-reason">
        {t('pausedPriceOutOfRange', { fiat: offer.fiatCurrency, asset: offer.asset })}
      </p>
    );
  }
  if (offer.pauseReason !== 'method_removed') return <p className="lt-hint">{t('pausedByYou')}</p>;
  return (
    <p className="lt-hint" data-testid="pause-reason">
      {t('pausedMethodRemoved', { fiat: offer.fiatCurrency })}
    </p>
  );
}
