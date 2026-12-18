import { useRef, useState, type ReactNode } from 'react';
import type { ApiResult } from '../../shared/api';
import { useResource } from '../../shared/resource';
import { useFocusOn } from '../../shared/focus-on';
import { useJournalRestore } from '../../shared/journal-restore';
import { useLifetime } from '../../shared/lifetime';
import {
  ChooseField,
  Door,
  ErrLine,
  Icon,
  Key,
  Note,
  Panel,
  PanelKeys,
  PanelLink,
  PLine,
  Row,
  Rows,
  Sheet,
  StatusWord,
  TextField,
} from '@intafaced/ui/app';
import { AppFailure, AppState, DetailLines, ExactAmount, SellerFigures } from './p2p-app/parts';
import { PAUSED_OFFERS_SHOWN, type PersonalPayApi } from './pay-api';
import { id, type BoardQuery, type BoardSort, type Offer, type OfferPage } from './schemas';
import { payCopy, PayCopy, payRefusal } from './copy';
import { offerCopy } from './p2p-offer-copy';
import { shortReference } from '../../shared/reference';
import { MutationResult, PayAmount, PayDetails, PayState, ReviewedAction, Status } from './volt/parts';
import { TakeOfferPanel } from './personal/P2PDepth';
import { TraderName, TraderSummary, useTraders, type TraderRecords } from './personal/Trader';
import { isOwnOffer } from './personal/p2p-model';
import { p2pDepth } from './personal/p2p-depth-copy';
import { OfferSettlement } from './personal/Settlement';
import { settlementCopy } from './personal/settlement-copy';
import { MyAdsLifecycle, StateSince, closeRefusal } from './personal/p2p-my-ads';
import { myAdsCopy } from './personal/p2p-my-ads-copy';
import { OfferSharing } from './personal/p2p-share';
import { BulkAds, MerchantPresence } from './personal/p2p-console';
import { CounterpartyLink, offerReturn, p2pReturn, type P2PReturn } from './p2p-return';
import { useOfferChoice } from './p2p-board/offer-choice';

function deviceOriginals(userId: string | null): { ids: string[]; failed: boolean } {
  if (!userId) return { ids: [], failed: false };
  try {
    const prefix = `pay.unresolved:${userId}:offer:`;
    const found = new Set<string>();
    for (const storage of [localStorage, sessionStorage]) {
      for (let index = 0; index < storage.length; index++) {
        const key = storage.key(index);
        if (!key?.startsWith(prefix)) continue;
        const reference = key.slice(prefix.length);
        if (id.safeParse(reference).success) found.add(reference.toLowerCase());
      }
    }
    return { ids: [...found], failed: false };
  } catch {
    return { ids: [], failed: true };
  }
}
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
const BOARD_ASSETS = ['USDT', 'USDC'] as const;
function boardAssetOptions(chosen: string, all: string): { value: string; label: string }[] {
  const assets: string[] = [...BOARD_ASSETS];
  if (chosen && !assets.includes(chosen)) assets.push(chosen);
  return [{ value: '', label: all }, ...assets.map((asset) => ({ value: asset, label: asset }))];
}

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

export function P2POffers({ pay, userId }: { pay: PersonalPayApi; userId: string | null }) {
  const { Copy, t, languageFor, directionFor } = offerCopy.useCopy();
  const arrival = new URL(p2pReturn(location.pathname + location.search + location.hash).href, location.origin);
  const initialFilter = {
    ...(arrival.searchParams.get('asset') ? { asset: arrival.searchParams.get('asset')! } : {}),
    ...(arrival.searchParams.get('fiatCurrency') ? { fiatCurrency: arrival.searchParams.get('fiatCurrency')! } : {}),
    ...(arrival.searchParams.get('side') ? { side: arrival.searchParams.get('side') as 'buy' | 'sell' } : {}),
    ...(arrival.searchParams.get('methodId') ? { methodId: arrival.searchParams.get('methodId')! } : {}),
    ...(arrival.searchParams.get('fiatCurrency') && FIAT_AMOUNT.test(arrival.searchParams.get('fiatAmount') ?? '')
      ? { fiatAmount: arrival.searchParams.get('fiatAmount')! }
      : {}),
    ...(arrival.searchParams.get('sort') === 'price_desc' ? { sort: 'price_desc' as const } : {}),
  };
  const [asset, setAsset] = useState(initialFilter.asset ?? ''),
    [fiat, setFiat] = useState(initialFilter.fiatCurrency ?? ''),
    [side, setSide] = useState(initialFilter.side ?? ''),
    [method, setMethod] = useState(initialFilter.methodId ?? ''),
    [fiatAmount, setFiatAmount] = useState(initialFilter.fiatAmount ?? ''),
    [sort, setSort] = useState<BoardSort>(initialFilter.sort ?? 'price_asc');
  const [filter, setFilter] = useState<BoardQuery>(initialFilter);
  const [reference, setReference] = useState('');
  const [knownOpen, setKnownOpen] = useState(false);
  const [error, setError] = useState<
    'fiatCurrencyMustUseItsThreeLetter' | 'invalidId' | 'fiatAmountNeedsCurrency' | 'fiatAmountInvalid' | null
  >(null);
  const { selected, choose, close, current, placeMarketHeading } = useOfferChoice(userId, arrival.searchParams.get('offerId'));
  const query = { ...filter, ...(userId ? { makerId: userId } : {}) };
  const list = useResource(
    (signal) => pay.offerPage({ ...query, limit: BOARD_PAGE }, signal),
    `pay:offer-page:${userId}:${JSON.stringify(query)}`,
  );
  const [pausedRevision, setPausedRevision] = useState(0);
  const currencies = useResource((signal) => pay.fiat(signal), 'pay:fiat');
  const registeredMethods = useResource((signal) => pay.methods(signal), 'pay:registered-methods');
  const originals = deviceOriginals(userId);
  return (
    <div lang={languageFor('current')} dir={directionFor('current')}>
      <div tabIndex={-1} ref={placeMarketHeading} aria-label={payCopy.t('p2pOffers')}>
        <Panel
          title={payCopy.t('yourOffers')}
          action={
            <span className="app-p2p-headlinks">
              <a className="app-link" href="/uc/ad/create">
                <PayCopy k="createOffer" />
              </a>
              <PanelLink icon="refresh" onPress={list.reload}>
                <Copy k="refreshMarket" />
              </PanelLink>
            </span>
          }
        >
          <PLine top>{t('ownerWindow')}</PLine>
          {originals.failed && (
            <Note
              name={payCopy.t('recoveryStorageTitle')}
              sub={
                <>
                  <Copy k="originalStorage" />{' '}
                  <a className="app-link" href="/support">
                    {payCopy.t('contactSupport')}
                  </a>
                </>
              }
            />
          )}
          {originals.ids.length > 0 && (
            <section aria-label={t('originals')} className="app-pfig">
              <h3 className="app-label app-t2">
                <Copy k="originals" />
              </h3>
              <PanelKeys>
                {originals.ids.map((ref) => (
                  <Key key={ref} variant="line" onClick={(event) => choose(ref, event.currentTarget)}>
                    <span lang="zxx">{ref}</span>
                  </Key>
                ))}
              </PanelKeys>
            </section>
          )}
          <form
            className="app-filters app-p2p-filters"
            data-testid="pay-filters"
            aria-label={t('filters')}
            onSubmit={(event) => {
              event.preventDefault();
              if (fiat && fiat.length !== 3) {
                setError('fiatCurrencyMustUseItsThreeLetter');
                return;
              }
              const amount = fiatAmount.trim();
              if (amount && !FIAT_AMOUNT.test(amount)) {
                setError('fiatAmountInvalid');
                return;
              }
              if (amount && !fiat) {
                setError('fiatAmountNeedsCurrency');
                return;
              }
              setError(null);
              setFilter({
                ...(asset.trim() ? { asset: asset.trim() } : {}),
                ...(fiat ? { fiatCurrency: fiat } : {}),
                ...(side ? { side: side as 'buy' | 'sell' } : {}),
                ...(method ? { methodId: method } : {}),
                ...(amount ? { fiatAmount: amount } : {}),
                ...(sort !== 'price_asc' ? { sort } : {}),
              });
            }}
          >
            <span className="app-p2p-filters__name app-label app-t2">
              <Copy k="filters" />
            </span>
            <ChooseField
              label={payCopy.t('asset')}
              value={asset}
              onChange={setAsset}
              options={boardAssetOptions(asset, p2pDepth.t('anyAsset'))}
            />
            <ChooseField
              label={<PayCopy k="fiatCurrency" />}
              value={fiat}
              onChange={setFiat}
              options={[
                { value: '', label: payCopy.t('allReturnedCurrencies') },
                ...(currencies.resource.status === 'ready'
                  ? currencies.resource.data.map((currency) => ({ value: currency.code, label: `${currency.code} · ${currency.name}` }))
                  : []),
              ]}
            />
            <ChooseField
              label={<PayCopy k="makerSide" />}
              value={side}
              onChange={setSide}
              options={[
                { value: '', label: payCopy.t('buyAndSell') },
                { value: 'sell', label: payCopy.t('sellingAsset') },
                { value: 'buy', label: payCopy.t('buyingAsset') },
              ]}
            />
            <ChooseField
              label={p2pDepth.t('filterMethod')}
              value={method}
              onChange={setMethod}
              options={[
                { value: '', label: p2pDepth.t('anyMethod') },
                ...(registeredMethods.resource.status === 'ready'
                  ? [...new Map(registeredMethods.resource.data.map((entry) => [entry.methodId, entry.label])).entries()].map(
                      ([methodId, label]) => ({ value: methodId, label }),
                    )
                  : []),
              ]}
            />
            <TextField
              label={t('fiatAmount')}
              value={fiatAmount}
              inputMode="decimal"
              onChange={(event) => setFiatAmount(event.target.value)}
              maxLength={40}
            />
            <div style={{ flex: '1 1 max-content', minInlineSize: 'max-content' }} data-testid="p2p-sort-control">
              <ChooseField
                label={t('sort')}
                value={sort}
                onChange={(value) => setSort(value as BoardSort)}
                options={[
                  { value: 'price_asc', label: t('sortPriceAsc') },
                  { value: 'price_desc', label: t('sortPriceDesc') },
                ]}
              />
            </div>
            <Key variant="line" type="submit">
              <PayCopy k="applyFilters" />
            </Key>
          </form>
          {currencies.resource.status === 'failed' && <AppFailure result={currencies.resource.failure} retry={currencies.reload} />}
          {error && (
            <ErrLine>
              {error === 'invalidId' || error === 'fiatAmountNeedsCurrency' || error === 'fiatAmountInvalid' ? t(error) : payCopy.t(error)}
            </ErrLine>
          )}
          <AppState resource={list.resource} retry={list.reload} empty={payCopy.t('noOffersReturnedForTheseFilters')}>
            {(first) => (
              <BoardPages pay={pay} first={first} query={query} end={t('boardEnd')}>
                {(visible) => (
                  <>
                    {visible.length ? (
                      <Rows label={payCopy.t('p2pOffers')}>
                        {visible.map((offer) => (
                          <li key={offer.id} data-testid="p2p-offer-row" data-offer-id={offer.id} data-own="true">
                            <Row
                              name={<OfferSide offer={offer} own />}
                              sub={
                                <span className="app-p2p-offer__sub">
                                  <span lang="zxx" data-testid="p2p-offer-methods">
                                    {offerMethods(offer).join(', ') || payCopy.t('noUsableMethodsDeclared')}
                                  </span>
                                  <OfferSettlement offer={offer} label={(methodId) => methodId} />
                                  <StateSince offer={offer} />
                                  <span>
                                    <Copy k="limit" />{' '}
                                    <span data-testid="p2p-offer-limits">
                                      <ExactAmount value={offer.minAmount} unit={offer.asset} /> –{' '}
                                      <ExactAmount value={offer.maxAmount} unit={offer.asset} />
                                    </span>
                                    {' · '}
                                    <PayCopy k="remainingQuantity" /> <ExactAmount value={offer.remainingAmount} unit={offer.asset} />
                                  </span>
                                </span>
                              }
                              trailing={
                                <span className="app-row__end">
                                  <OfferPrice offer={offer} />
                                  <StatusWord tone={offerTone(offer.status)}>
                                    <span lang="zxx">{offer.status.replaceAll('_', ' ')}</span>
                                  </StatusWord>
                                  <span
                                    className="app-p2p-door"
                                    onClick={(event) => {
                                      const pressed = (event.target as HTMLElement).closest('button');
                                      if (pressed) choose(offer.id, pressed);
                                    }}
                                  >
                                    <Door>
                                      <Copy k="inspect" />
                                    </Door>
                                  </span>
                                </span>
                              }
                            />
                          </li>
                        ))}
                      </Rows>
                    ) : (
                      <Note
                        center
                        tight
                        name={payCopy.t('noOwnOffersInThisWindow')}
                        sub={<PayCopy k="increaseTheWindowOrChooseFiltersTo" />}
                      />
                    )}
                    {filter.fiatAmount ? <PLine>{t('fiatAmountFloats')}</PLine> : null}
                  </>
                )}
              </BoardPages>
            )}
          </AppState>
          <PausedOffers pay={pay} userId={userId} revision={pausedRevision} choose={choose} />
          <MyAdsLifecycle
            pay={pay}
            userId={userId}
            revision={pausedRevision}
            choose={choose}
            onChanged={() => {
              list.reload();
              setPausedRevision((n) => n + 1);
            }}
            side={(offer) => <OfferSide offer={offer} own />}
          />
          <MerchantPresence pay={pay} userId={userId} onChanged={() => list.reload()} />
          <BulkAds
            pay={pay}
            userId={userId}
            revision={pausedRevision}
            side={(offer) => <OfferSide offer={offer} own />}
            onChanged={() => {
              list.reload();
              setPausedRevision((n) => n + 1);
            }}
          />
          <PLine ruled>
            <Copy k="window" />
          </PLine>
          <details className="app-p2p-known" open={knownOpen} onToggle={(event) => setKnownOpen(event.currentTarget.open)}>
            <summary className="app-link">
              <Copy k="known" />
            </summary>
            {knownOpen ? (
              <form
                className="app-pfig"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!id.safeParse(reference.trim()).success) {
                    setError('invalidId');
                    return;
                  }
                  setError(null);
                  choose(reference.trim(), event.currentTarget.querySelector('button')!);
                }}
              >
                <TextField label={t('knownId')} value={reference} onChange={(event) => setReference(event.target.value)} maxLength={36} />
                <PanelKeys>
                  <Key variant="line" type="submit">
                    <Copy k="inspect" />
                  </Key>
                </PanelKeys>
              </form>
            ) : null}
          </details>
        </Panel>
      </div>
      {selected && (
        <Sheet title={t('current')} test={false} onClose={close}>
          <OfferInspector
            key={selected.serial}
            pay={pay}
            userId={userId}
            offerId={selected.id}
            returnTo={offerReturn(selected.id, filter, BOARD_PAGE)}
            onMarketChange={() => {
              list.reload();
              setPausedRevision((n) => n + 1);
            }}
            current={current}
            close={close}
          />
        </Sheet>
      )}
    </div>
  );
}
export function OfferInspector({
  pay,
  userId,
  offerId,
  returnTo,
  onMarketChange,
  current,
  close,
}: {
  pay: PersonalPayApi;
  userId: string | null;
  offerId: string;
  returnTo: P2PReturn;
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
            returnTo={returnTo}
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
  returnTo,
  userId,
  locked,
  current,
  recoveryCurrent,
  outcome,
}: {
  pay: PersonalPayApi;
  offer: Offer;
  returnTo: P2PReturn;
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
            <Key variant="line" href={`/uc/ad/update?offerId=${encodeURIComponent(offer.id)}`}>
              {p2pDepth.t('editOffer')}
            </Key>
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
      ) : (
        <>
          {id.safeParse(offer.makerId).success && (
            <CounterpartyLink userId={offer.makerId} returnTo={returnTo}>
              <PayCopy k="reviewCounterparty" />
            </CounterpartyLink>
          )}
          {offer.status === 'active' ? <TakeOfferPanel offer={offer} pay={pay} userId={userId} /> : null}
        </>
      )}
    </div>
  );
}

function PausedOffers({
  pay,
  userId,
  revision,
  choose,
}: {
  pay: PersonalPayApi;
  userId: string | null;
  revision: number;
  choose: (id: string, from: HTMLElement) => void;
}) {
  const { Copy, t } = offerCopy.useCopy();
  const paused = useResource((signal) => pay.pausedOffers(signal), `pay:paused-offers:${userId}:${revision}`);
  return (
    <section className="lt-stack" aria-label={t('pausedTitle')} data-testid="paused-offers">
      <h3>
        <Copy k="pausedTitle" />
      </h3>
      <PayState resource={paused.resource} retry={paused.reload} empty={t('pausedNone')}>
        {(offers) => (
          <>
            {offers.length >= PAUSED_OFFERS_SHOWN ? (
              <p className="lt-hint">{t('pausedMore', { count: String(PAUSED_OFFERS_SHOWN) })}</p>
            ) : null}
            <ul>
              {offers.map((offer) => (
                <li key={offer.id} data-testid="p2p-offer-row" data-offer-id={offer.id} data-pause-reason={offer.pauseReason ?? undefined}>
                  <div>
                    <strong>
                      <OfferSide offer={offer} own />
                    </strong>
                    <span className="lt-hint" lang="zxx">
                      {offerMethods(offer).join(', ') || payCopy.t('noUsableMethodsDeclared')}
                    </span>
                    <Status value={offer.status} />
                  </div>
                  <PauseReason offer={offer} />
                  <StateSince offer={offer} />
                  <Key variant="grey" onClick={(event) => choose(offer.id, event.currentTarget)}>
                    <Copy k="inspect" />
                  </Key>
                </li>
              ))}
            </ul>
          </>
        )}
      </PayState>
    </section>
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
      {t('pausedMethodRemoved', { fiat: offer.fiatCurrency })}{' '}
      <a className="lt-link" href="/p2p/methods">
        {t('pausedAddMethod')}
      </a>
    </p>
  );
}
