import { useCallback, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import type { ApiResult } from '../../shared/api';
import { useResource } from '../../shared/resource';
import { useFocusOn } from '../../shared/focus-on';
import { useJournalRestore } from '../../shared/journal-restore';
import { useLifetime } from '../../shared/lifetime';
import { Button, Fold, Select } from '@intafaced/ui/lit';
import { Field } from './volt/parts';
import { PAUSED_OFFERS_SHOWN, type PersonalPayApi } from './pay-api';
import { id, type BoardQuery, type BoardSort, type Offer, type OfferPage } from './schemas';
import { payCopy, PayCopy, payRefusal } from './copy';
import { offerCopy } from './p2p-offer-copy';
import { shortReference } from '../../shared/reference';
import { MutationResult, PayAmount, PayDetails, PayFailure, PayNotice, PaySection, PayState, ReviewedAction, Status } from './volt/parts';
import { OfferTabs, TakeOfferPanel } from './personal/P2PDepth';
import { TraderName, TraderSummary, useTraders, type TraderRecords } from './personal/Trader';
import { isOwnOffer } from './personal/p2p-model';
import { p2pDepth } from './personal/p2p-depth-copy';
import { OfferSettlement } from './personal/Settlement';
import { settlementCopy } from './personal/settlement-copy';
import { MyAdsLifecycle, StateSince, closeRefusal } from './personal/p2p-my-ads';
import { myAdsCopy } from './personal/p2p-my-ads-copy';
import { OfferSharing } from './personal/p2p-share';
import { BulkAds, MerchantPresence } from './personal/p2p-console';
import { betaHidden, blockedFeatureFor } from '../../app/feature-registry';
import { waitsForCopy } from '../../app/waits-for-copy';
import { CounterpartyLink, offerReturn, p2pReturn, closeReturnedOffer, consumeMarketArrival, type P2PReturn } from './p2p-return';

/** Only the owner-key/reference names are enumerated. Opaque originals are
 * left intact and the shared journal separately validates every admission. */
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
/** P-disputes-security-09: a details row for an ad's non-instant methods, or none when they are all instant. */
const settlementRow = (offer: Offer): [string, ReactNode][] =>
  offer.nonInstantMethods?.length ? [[settlementCopy.t('label'), <OfferSettlement offer={offer} label={(methodId) => methodId} />]] : [];
/** The assets a first-time trader looks for, offered in the Asset filter; one arriving in the address is kept. */
export const BOARD_ASSETS = ['USDT', 'USDC'] as const;
export function boardAssetOptions(chosen: string, all: string): { value: string; label: string }[] {
  const assets: string[] = [...BOARD_ASSETS];
  if (chosen && !assets.includes(chosen)) assets.push(chosen);
  return [{ value: '', label: all }, ...assets.map((asset) => ({ value: asset, label: asset }))];
}

const CREATE_OFFER = '/uc/ad/create';

/**
 * An empty offer board says what to do next (issue 14896): post an offer, or fund another way. Where the beta keeps
 * posting off, its link draws nothing (beta-links.ts), so the board names what posting waits for instead.
 */
export function EmptyBoard() {
  const reasons = waitsForCopy.useCopy();
  const postingWaits = betaHidden(CREATE_OFFER) ? blockedFeatureFor(CREATE_OFFER)?.waitsFor : undefined;
  return (
    <PayNotice title={p2pDepth.t('offersNoneBoardTitle')}>
      {p2pDepth.t('offersNoneBoardBody')}
      <span className="lt-stack" data-testid="p2p-empty-next">
        {postingWaits ? (
          <span>{p2pDepth.t('offersNonePostWaits', { reason: reasons.t(postingWaits) })}</span>
        ) : (
          <a className="lt-link" href={CREATE_OFFER}>
            {p2pDepth.t('offersNonePost')}
          </a>
        )}
        <a className="lt-link" href="/wallet/venue">
          {p2pDepth.t('offersNoneDeposit')}
        </a>
        <a className="lt-link" href="/trade/convert">
          {p2pDepth.t('offersNoneConvert')}
        </a>
      </span>
    </PayNotice>
  );
}

function OfferLimits({ offer }: { offer: Offer }) {
  return (
    <span>
      <PayAmount value={offer.minAmount} unit={offer.asset} label={payCopy.t('assetLimits')} />
      <span>–</span>
      <PayAmount value={offer.maxAmount} unit={offer.asset} label={payCopy.t('assetLimits')} />
    </span>
  );
}
function OfferPrice({ offer }: { offer: Offer }) {
  const { Copy, t } = offerCopy.useCopy();
  return (
    <div data-testid="p2p-offer-price">
      {offer.priceType === 'float' ? (
        <>
          <span className="lt-hint">
            <Copy k="referenceFactor" />
          </span>
          <PayAmount value={offer.price} unit={t('multiplier')} label={t('referenceFactor')} />
          {offer.referencePrice ? (
            <>
              {offer.resolvedPrice ? (
                <span data-testid="p2p-offer-resolved-price">
                  <Copy k="resolvedPrice" />{' '}
                  <PayAmount value={offer.resolvedPrice} unit={`${offer.fiatCurrency} / ${offer.asset}`} label={t('resolvedPrice')} />
                </span>
              ) : null}
              <span className="lt-hint">
                <Copy k="referencePrice" />{' '}
                <PayAmount value={offer.referencePrice} unit={`${offer.fiatCurrency} / ${offer.asset}`} label={t('referencePrice')} />
              </span>
            </>
          ) : offer.referencePrice === null ? (
            <span className="lt-hint" data-testid="p2p-offer-needs-feed">
              <Copy k="needsFeed" params={{ fiat: offer.fiatCurrency, asset: offer.asset }} />
            </span>
          ) : (
            <span className="lt-hint">
              <Copy k="unresolvedPrice" params={{ fiat: offer.fiatCurrency, asset: offer.asset }} />
            </span>
          )}
        </>
      ) : (
        <>
          <PayAmount value={offer.price} unit={`${offer.fiatCurrency} / ${offer.asset}`} label={payCopy.t('price')} />
          <span className="lt-hint">{t('fixed')}</span>
        </>
      )}
    </div>
  );
}
/** The side from the reader's own seat: what they would do on a stranger's offer, or what they are doing on their own. */
function OfferSide({ offer, own }: { offer: Offer; own: boolean }) {
  const { t } = p2pDepth.useCopy();
  const key = own ? (offer.side === 'sell' ? 'ownSell' : 'ownBuy') : offer.side === 'sell' ? 'sideBuyFrom' : 'sideSellTo';
  return <>{t(key, { asset: offer.asset })}</>;
}
/** Board page size. Every further page continues the service's own keyset, so no row is missed or shown twice. */
const PAGE = 50;
const FIAT_AMOUNT = /^\d{1,18}(\.\d{1,18})?$/;

/** The board's pages under one query: the first page from the read, then "Show more" continues with the cursor. */
function BoardPages({
  pay,
  first,
  query,
  traderIds = () => [],
  children,
}: {
  pay: PersonalPayApi;
  first: OfferPage;
  query: BoardQuery & { makerId?: string };
  /** Whose trading record each row shows, over every loaded page. */
  traderIds?: (rows: Offer[]) => string[];
  children: (rows: Offer[], traders: TraderRecords) => ReactNode;
}) {
  const { t } = offerCopy.useCopy();
  const [rows, setRows] = useState<Offer[]>(first.offers);
  const [cursor, setCursor] = useState(first.nextCursor);
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState<Extract<ApiResult<unknown>, { ok: false }> | null>(null);
  // A reload or new filters unmount these pages: a page still in flight is cancelled and never lands.
  const inflight = useRef<AbortController | null>(null);
  useLifetime(() => inflight.current?.abort());
  const more = async () => {
    if (!cursor) return;
    inflight.current?.abort();
    const controller = (inflight.current = new AbortController());
    setLoading(true);
    setFailure(null);
    const result = await pay.offerPage({ ...query, limit: PAGE, cursor }, controller.signal);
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
      {failure ? <PayFailure result={failure} retry={more} /> : null}
      {cursor ? (
        <Button tone="secondary" onClick={more} disabled={loading}>
          {loading ? t('loadingMore') : t('showMore')}
        </Button>
      ) : rows.length > 0 ? (
        <p className="lt-hint">{t('boardEnd')}</p>
      ) : null}
    </>
  );
}

export function P2POffers({ pay, userId, mine }: { pay: PersonalPayApi; userId: string | null; mine: boolean }) {
  const { Copy, t, languageFor, directionFor } = offerCopy.useCopy();
  const arrival = new URL(p2pReturn(location.pathname + location.search + location.hash).href, location.origin);
  // P-ads-merchant-07: an ad opened from a share link carries its token; the ad's reads, quote and take send it.
  const sharedOfferId = new URLSearchParams(location.search).get('offerId');
  const sharedToken = new URLSearchParams(location.search).get('share');
  if (!mine && sharedOfferId && sharedToken) pay.rememberShare(sharedOfferId, sharedToken);
  const initialFilter = {
    ...(arrival.searchParams.get('asset') ? { asset: arrival.searchParams.get('asset')! } : {}),
    ...(arrival.searchParams.get('fiatCurrency') ? { fiatCurrency: arrival.searchParams.get('fiatCurrency')! } : {}),
    ...(arrival.searchParams.get('side') ? { side: arrival.searchParams.get('side') as 'buy' | 'sell' } : {}),
    ...(arrival.searchParams.get('methodId') ? { methodId: arrival.searchParams.get('methodId')! } : {}),
    // An amount means something only in one currency, as on Apply.
    ...(arrival.searchParams.get('fiatCurrency') && FIAT_AMOUNT.test(arrival.searchParams.get('fiatAmount') ?? '')
      ? { fiatAmount: arrival.searchParams.get('fiatAmount')! }
      : {}),
    // The default order is no parameter, as on Apply, so one query has one cache key.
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
  // Offers from one person, from a counterparty page; your own offers on "Your offers". Both filtered by the service.
  const makerParam = arrival.searchParams.get('makerId');
  const maker = makerParam && id.safeParse(makerParam).success ? makerParam.toLowerCase() : '';
  const makerId = mine ? (userId ?? undefined) : maker || undefined;
  const [error, setError] = useState<
    'fiatCurrencyMustUseItsThreeLetter' | 'invalidId' | 'fiatAmountNeedsCurrency' | 'fiatAmountInvalid' | null
  >(null);
  const [selected, setSelected] = useState<{ id: string; serial: number } | null>(() =>
    arrival.searchParams.get('offerId') ? { id: arrival.searchParams.get('offerId')!.toLowerCase(), serial: 0 } : null,
  );
  const lifetime = useRef({ serial: 0, selected: selected as typeof selected });
  const alive = useLifetime(() => {
    lifetime.current.selected = null;
    lifetime.current.serial++;
  });
  const returnTarget = useRef<HTMLElement | null>(null),
    marketHeading = useRef<HTMLDivElement | null>(null);
  const arrivedAs = useRef(userId);
  const placeMarketHeading = useCallback((node: HTMLDivElement | null) => {
    marketHeading.current = node;
    if (node && consumeMarketArrival(arrivedAs.current)) {
      node.focus({ preventScroll: true });
      node.scrollIntoView({ block: 'nearest' });
    }
  }, []);
  const choose = (offerId: string, target: HTMLElement) => {
    if (!alive.current) return;
    const next = { id: offerId.toLowerCase(), serial: ++lifetime.current.serial };
    lifetime.current.selected = next;
    returnTarget.current = target;
    setSelected(next);
  };
  const close = () => {
    lifetime.current.selected = null;
    lifetime.current.serial++;
    if (new URLSearchParams(location.search).has('offerId')) {
      closeReturnedOffer(userId);
      return;
    }
    flushSync(() => setSelected(null));
    const target = returnTarget.current?.isConnected ? returnTarget.current : marketHeading.current;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'nearest' });
  };
  const query = { ...filter, ...(makerId ? { makerId } : {}) };
  const list = useResource(
    (signal) => pay.offerPage({ ...query, limit: PAGE }, signal),
    `pay:offer-page:${userId}:${JSON.stringify(query)}`,
  );
  const [pausedRevision, setPausedRevision] = useState(0);
  const currencies = useResource((signal) => pay.fiat(signal), 'pay:fiat');
  const registeredMethods = useResource((signal) => pay.methods(signal), 'pay:registered-methods');
  const originals = deviceOriginals(userId);
  return (
    <div lang={languageFor('current')} dir={directionFor('current')}>
      <div tabIndex={-1} ref={placeMarketHeading} aria-label={payCopy.t('p2pOffers')}>
        <PaySection
          title={mine ? payCopy.t('yourOffers') : payCopy.t('offerBoard')}
          description={mine ? t('ownerWindow') : undefined}
          action={
            <a className="lt-link lt-link-alone" href="/uc/ad/create">
              <PayCopy k="createOffer" />
              <span className="lt-arrow lt-arrow-go" aria-hidden="true" />
            </a>
          }
        >
          {originals.failed && (
            <PayNotice title={payCopy.t('recoveryStorageTitle')}>
              <Copy k="originalStorage" />{' '}
              <a className="lt-link" href="/support">
                {payCopy.t('contactSupport')}
              </a>
            </PayNotice>
          )}
          {originals.ids.length > 0 && (
            <section aria-label={t('originals')}>
              <h3>
                <Copy k="originals" />
              </h3>
              {originals.ids.map((ref) => (
                <Button key={ref} tone="quiet" onClick={(event) => choose(ref, event.currentTarget)}>
                  <span lang="zxx">{ref}</span>
                </Button>
              ))}
            </section>
          )}
          {!mine ? (
            <OfferTabs
              side={side as '' | 'buy' | 'sell'}
              onSide={(next) => {
                setSide(next);
                setFilter((previous) => {
                  const { side: _dropped, ...rest } = previous;
                  return next ? { ...rest, side: next } : rest;
                });
              }}
            />
          ) : null}
          {maker ? (
            <p>
              <span lang="zxx">{p2pDepth.t('makerNotice', { maker: shortReference(maker) })}</span>
              <a className="lt-link" href={location.pathname}>
                {p2pDepth.t('makerClear')}
              </a>
            </p>
          ) : null}
          <Fold title={<Copy k="filters" />}>
            <form
              className="lt-field-row p2p-toolbar"
              data-testid="pay-filters"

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
                // An amount means something only in one currency.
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
              <Select
                label={payCopy.t('asset')}
                value={asset}
                onChange={setAsset}
                options={boardAssetOptions(asset, p2pDepth.t('anyAsset'))}
              />
              <Select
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
              <Select
                label={<PayCopy k="makerSide" />}
                value={side}
                onChange={setSide}
                options={[
                  { value: '', label: payCopy.t('buyAndSell') },
                  { value: 'sell', label: payCopy.t('sellingAsset') },
                  { value: 'buy', label: payCopy.t('buyingAsset') },
                ]}
              />
              <Select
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
              <Field
                label={t('fiatAmount')}
                value={fiatAmount}
                inputMode="decimal"
                onChange={(event) => setFiatAmount(event.target.value)}
                maxLength={40}
              />
              <Select
                label={t('sort')}
                value={sort}
                onChange={(value) => setSort(value as BoardSort)}
                options={[
                  { value: 'price_asc', label: t('sortPriceAsc') },
                  { value: 'price_desc', label: t('sortPriceDesc') },
                ]}
              />
              <Button type="submit" tone="secondary">
                <PayCopy k="applyFilters" />
              </Button>
            </form>
            {currencies.resource.status === 'failed' && <PayFailure result={currencies.resource.failure} retry={currencies.reload} />}
          </Fold>
          {error && (
            <p role="alert" className="lt-refusal">
              {error === 'invalidId' || error === 'fiatAmountNeedsCurrency' || error === 'fiatAmountInvalid' ? t(error) : payCopy.t(error)}
            </p>
          )}
          <PayState resource={list.resource} retry={list.reload} empty={payCopy.t('noOffersReturnedForTheseFilters')}>
            {(first) => (
              <BoardPages
                pay={pay}
                first={first}
                query={query}
                traderIds={(rows) => (mine ? [] : rows.filter((offer) => !isOwnOffer(offer, userId)).map((offer) => offer.makerId))}
              >
                {(visible, traders) => (
                  <>
                    {visible.length ? (
                      <ul className="p2p-offers" aria-label={payCopy.t('p2pOffers')}>
                        {visible.map((offer) => {
                          const own = isOwnOffer(offer, userId);
                          const record = traders[offer.makerId.toLowerCase()];
                          return (
                            <li
                              key={offer.id}
                              data-testid="p2p-offer-row"

                              data-offer-id={offer.id}
                              data-own={own ? 'true' : undefined}
                            >
                              <div>
                                <strong>
                                  <OfferSide offer={offer} own={own} />
                                </strong>
                                {own ? (
                                  mine ? null : (
                                    <span>
                                      <strong>{p2pDepth.t('yourOffer')}</strong>
                                    </span>
                                  )
                                ) : (
                                  <>
                                    <span data-testid="p2p-offer-trader">
                                      <TraderName record={record} />
                                    </span>
                                    <TraderSummary record={record} />
                                  </>
                                )}
                                <span className="lt-hint" lang="zxx" data-testid="p2p-offer-methods">
                                  {offerMethods(offer).join(', ') || payCopy.t('noUsableMethodsDeclared')}
                                </span>
                                <OfferSettlement offer={offer} label={(methodId) => methodId} />
                                <Status value={offer.status} />
                              </div>
                              {mine ? <StateSince offer={offer} /> : null}
                              <OfferPrice offer={offer} />
                              <div>
                                <span className="lt-hint">
                                  <Copy k="limit" />
                                </span>
                                <span data-testid="p2p-offer-limits">
                                  <PayAmount value={offer.minAmount} unit={offer.asset} label={payCopy.t('assetLimits')} /> –{' '}
                                  <PayAmount value={offer.maxAmount} unit={offer.asset} label={payCopy.t('assetLimits')} />
                                </span>
                                <span className="lt-hint">
                                  <PayCopy k="remainingQuantity" />
                                </span>
                                <PayAmount value={offer.remainingAmount} unit={offer.asset} label={payCopy.t('remainingQuantity')} />
                              </div>
                              <Button tone="secondary" onClick={(event) => choose(offer.id, event.currentTarget)}>
                                <Copy k="inspect" />
                              </Button>
                            </li>
                          );
                        })}
                      </ul>
                    ) : mine ? (
                      <PayNotice title={payCopy.t('noOwnOffersInThisWindow')}>
                        <PayCopy k="increaseTheWindowOrChooseFiltersTo" />
                      </PayNotice>
                    ) : (
                      <EmptyBoard />
                    )}
                    {filter.fiatAmount ? <p className="lt-hint">{t('fiatAmountFloats')}</p> : null}
                  </>
                )}
              </BoardPages>
            )}
          </PayState>
          {mine ? <PausedOffers pay={pay} userId={userId} revision={pausedRevision} choose={choose} /> : null}
          {mine ? (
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
          ) : null}
          {mine ? <MerchantPresence pay={pay} userId={userId} onChanged={() => list.reload()} /> : null}
          {mine ? (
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
          ) : null}
          <p className="lt-hint">
            <Copy k="window" />
          </p>
          <Button tone="quiet" onClick={list.reload}>
            <Copy k="refreshMarket" />
          </Button>
          <Fold title={<Copy k="known" />}>
            <form
              className="lt-stack"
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
              <Field label={t('knownId')} value={reference} onChange={(event) => setReference(event.target.value)} maxLength={36} />
              <Button type="submit" tone="secondary">
                <Copy k="inspect" />
              </Button>
            </form>
          </Fold>
        </PaySection>
      </div>
      {selected && (
        <OfferInspector
          key={selected.serial}
          pay={pay}
          userId={userId}
          offerId={selected.id}
          returnTo={offerReturn(selected.id, filter, PAGE)}
          mine={mine}
          onMarketChange={() => {
            list.reload();
            setPausedRevision((n) => n + 1);
          }}
          current={() => alive.current && lifetime.current.selected === selected}
          close={() => {
            if (lifetime.current.selected === selected) close();
          }}
        />
      )}
    </div>
  );
}
function OfferInspector({
  pay,
  userId,
  offerId,
  returnTo,
  mine,
  onMarketChange,
  current,
  close,
}: {
  pay: PersonalPayApi;
  userId: string | null;
  offerId: string;
  returnTo: P2PReturn;
  mine: boolean;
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
    <section aria-label={t('current')}>
      <Button tone="quiet" onClick={close}>
        {t(mine ? 'backOwn' : 'back')}
      </Button>
      <div>
        <h2 tabIndex={-1} ref={heading}>
          {t('current')}
        </h2>
        <span lang="zxx" title={offerId}>
          {shortReference(offerId)}
        </span>
      </div>
      {!locked && <MutationResult result={actionResult} title={t('current')} />}
      {locked && (
        <section aria-label={knownReply ? t('replyRetained') : payCopy.t('originalOfferActionIsUnresolved')}>
          <h3 tabIndex={-1} ref={originalHeading}>
            {knownReply ? t('replyRetained') : payCopy.t('originalOfferActionIsUnresolved')}
          </h3>
          <p>
            <Copy k={knownReply ? 'replyRetainedBody' : 'originalBody'} />
          </p>
          <p lang="zxx">
            {pay.guard
              .references(key)
              .filter((ref) => ['pause', 'resume', 'close'].includes(ref))
              .join(', ')}
          </p>
          {pay.guard.problem(key) && (
            <PayNotice title={payCopy.t('recoveryStorageTitle')}>
              <PayCopy k="deviceRecoveryStorageIsUnavailableEnableSession" />
            </PayNotice>
          )}
          <MutationResult result={actionResult} title={t('current')} />
          <Button tone="secondary" disabled={busy} onClick={() => void checkOriginal()}>
            {pay.guard.knownCleanup(key) ? payCopy.t('retryLocalCleanup') : payCopy.t('checkOriginalOfferAction')}
          </Button>
          <MutationResult result={recovery} title={t('current')} />
        </section>
      )}
      {query.resource.status === 'failed' && (
        <p className="lt-hint">
          <Copy k="unavailableBody" />
        </p>
      )}
      <PayState resource={query.resource} retry={refresh}>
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
      </PayState>
      <Button tone="quiet" onClick={refresh}>
        <Copy k="refresh" />
      </Button>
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
  const { Copy, t } = offerCopy.useCopy();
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
    // P-ads-merchant-06: a close refused for open orders says how many, in plain words.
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
    <div>
      <div>
        <strong>
          <OfferSide offer={offer} own={own} />
        </strong>
        {own ? <strong>{p2pDepth.t('yourOffer')}</strong> : null}
        <Status value={offer.status} />
      </div>
      {own && offer.status === 'paused' ? <PauseReason offer={offer} /> : null}
      <OfferPrice offer={offer} />
      <PayDetails
        values={[
          [payCopy.t('assetLimits'), <OfferLimits offer={offer} />],
          [
            payCopy.t('remainingQuantity'),
            <PayAmount value={offer.remainingAmount} unit={offer.asset} label={payCopy.t('remainingQuantity')} />,
          ],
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
                <span>
                  <strong>
                    <TraderName record={record} />
                  </strong>
                  <TraderSummary record={record} />
                </span>,
              ],
        ]}
      />
      {own ? (
        offer.status !== 'closed' &&
        !locked && (
          <div className="lt-actions">
            <a className="lt-button lt-button-secondary" href={`/uc/ad/update?offerId=${encodeURIComponent(offer.id)}`}>
              {p2pDepth.t('editOffer')}
            </a>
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

/**
 * P-ads-merchant-18: the board lists active ads only, so the person's paused ads are listed here, each with why it is
 * paused and the way back (open it to resume; add a method first when the last one was removed).
 */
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
                  <Button tone="secondary" onClick={(event) => choose(offer.id, event.currentTarget)}>
                    <Copy k="inspect" />
                  </Button>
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
