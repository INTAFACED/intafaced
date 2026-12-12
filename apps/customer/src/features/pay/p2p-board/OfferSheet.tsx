import { useState, type ReactNode } from 'react';
import { Icon, Key, PanelKeys, Row, Sheet } from '@intafaced/ui/app';
import { num } from '../../../data';
import { useResource } from '../../../shared/resource';
import { shortReference } from '../../../shared/reference';
import { isTestBuild } from '../../../shared/test-build';
import { payCopy, PayCopy } from '../copy';
import { AppState, DetailLines, ExactAmount, SellerFigures } from '../p2p-app/parts';
import { offerCopy } from '../p2p-offer-copy';
import { CounterpartyLink, offerReturn } from '../p2p-return';
import { BOARD_PAGE, OfferInspector } from '../P2POffers';
import type { PersonalPayApi } from '../pay-api';
import { isOwnOffer, offerMethodIds } from '../personal/p2p-model';
import { p2pDepth } from '../personal/p2p-depth-copy';
import { TakeOfferPanel } from '../personal/P2PDepth';
import { OfferSettlement } from '../personal/Settlement';
import { settlementCopy } from '../personal/settlement-copy';
import { useTraders } from '../personal/Trader';
import { id, type BoardQuery, type Offer, type Reputation } from '../schemas';
import type { ApiResult } from '../../../shared/api';
import { boardCopy } from './board-copy';
import { personName, priceNow, useEscrowNames } from './parts';

type Props = {
  pay: PersonalPayApi;
  userId: string | null;
  offerId: string;
  filter: BoardQuery;
  methods: Map<string, string>;
  onMarketChange: () => void;
  current: () => boolean;
  close: () => void;
};

export function BoardOfferSheet({ pay, userId, offerId, filter, methods, onMarketChange, current, close }: Props) {
  const { t } = boardCopy.useCopy();
  const words = offerCopy.useCopy();
  const depth = p2pDepth.useCopy();
  const [openedAt] = useState(() => (new URLSearchParams(location.search).get('offerId') === offerId ? 'address' : 'board'));
  const read = useResource((signal) => {
    const token = new URLSearchParams(location.search).get('share');
    if (openedAt === 'address' && token) pay.rememberShare(offerId, token);
    return pay.offer(offerId, signal);
  }, `pay:offer:${userId}:${offerId}`);
  const offer = read.resource.status === 'ready' ? read.resource.data : null;
  const own = offer !== null && isOwnOffer(offer, userId);
  const record = useTraders(pay, offer && !own ? [offer.makerId] : [])[offer?.makerId.toLowerCase() ?? ''];
  const name = personName(record) ?? depth.t('traderUnnamed');
  const title = offer && !own ? t(offer.side === 'sell' ? 'sheetBuy' : 'sheetSell', { asset: offer.asset, name }) : words.t('current');
  const returnTo = offerReturn(offerId, filter, BOARD_PAGE);
  return (
    <Sheet title={title} test={isTestBuild()} onClose={close}>
      {own ? (
        <OfferInspector
          pay={pay}
          userId={userId}
          offerId={offerId}
          returnTo={returnTo}
          onMarketChange={onMarketChange}
          current={current}
          close={close}
        />
      ) : (
        <section className="app-p2p-offer" aria-label={words.t('current')}>
          <AppState resource={read.resource} retry={read.reload}>
            {(shown) => (
              <OfferBody
                pay={pay}
                userId={userId}
                offer={shown}
                record={record}
                methods={methods}
                refresh={read.reload}
                counterparty={
                  id.safeParse(shown.makerId).success ? (
                    <CounterpartyLink userId={shown.makerId} returnTo={returnTo}>
                      <PayCopy k="reviewCounterparty" />
                    </CounterpartyLink>
                  ) : null
                }
              />
            )}
          </AppState>
        </section>
      )}
    </Sheet>
  );
}

function OfferBody({
  pay,
  userId,
  offer,
  record,
  methods,
  refresh,
  counterparty,
}: {
  pay: PersonalPayApi;
  userId: string | null;
  offer: Offer;
  record: ApiResult<Reputation> | null | undefined;
  methods: Map<string, string>;
  refresh: () => void;
  counterparty: ReactNode;
}) {
  const { t } = boardCopy.useCopy();
  const words = offerCopy.useCopy();
  const depth = p2pDepth.useCopy();
  const escrow = useEscrowNames(pay, [offer.asset])(offer.asset);
  const eligibility = useResource((signal) => pay.eligibility(signal), `pay:p2p-eligibility:${userId}`);
  const verification =
    eligibility.resource.status === 'ready' ? eligibility.resource.data.checks.find((check) => check.id === 'verification') : undefined;
  const price = priceNow(offer);
  const perCoin = t('perCoin', { fiat: offer.fiatCurrency, asset: offer.asset });
  const method = offerMethodIds(offer)
    .map((one) => methods.get(one) ?? one)
    .join(', ');
  const asks = offer.takerRequirements;
  const LEVEL = { basic: 'reqLevelBasic', full: 'reqLevelFull', institutional: 'reqLevelInstitutional' } as const;
  const requirement = [
    asks?.minKycTier ? t('requirementLevel', { level: depth.t(LEVEL[asks.minKycTier]) }) : null,
    asks?.minCompletedOrders ? t('requirementOrders', { count: asks.minCompletedOrders }) : null,
    asks?.minCompletionRatePct ? t('requirementRate', { rate: asks.minCompletionRatePct }) : null,
  ].filter(Boolean);
  const lines = (payment: ReactNode, held: ReactNode): [string, ReactNode][] => [
    [
      t('price'),
      price ? (
        <span data-testid={offer.priceType === 'float' ? 'p2p-offer-resolved-price' : 'p2p-offer-price'}>
          <ExactAmount value={price} unit={perCoin} show={num.exactPrice} />
        </span>
      ) : (
        <span data-testid="p2p-offer-needs-feed">{words.t('needsFeed', { fiat: offer.fiatCurrency, asset: offer.asset })}</span>
      ),
    ],
    [t('payment'), payment],
    ...(offer.nonInstantMethods?.length
      ? ([[settlementCopy.t('label'), <OfferSettlement key="settlement" offer={offer} label={(one) => methods.get(one) ?? one} />]] as [
          string,
          ReactNode,
        ][])
      : []),
    [t('escrow'), held],
    [t('terms'), offer.terms ? <span lang="und">{offer.terms}</span> : payCopy.t('noTermsSupplied')],
    [t('requirement'), requirement.length ? requirement.join(', ') : t('requirementNone')],
  ];
  const takes = verification?.state !== 'not_met' && offer.status === 'active' && eligibility.resource.status !== 'loading';
  const more = (
    <details>
      <summary className="app-link">{t('more')}</summary>
      <DetailLines
        values={[
          [
            payCopy.t('offer'),
            <span lang="zxx" title={offer.id}>
              {shortReference(offer.id)}
            </span>,
          ],
          [
            payCopy.t('assetLimits'),
            <span data-testid="p2p-offer-asset-limits">
              <ExactAmount value={offer.minAmount} /> – <ExactAmount value={offer.maxAmount} unit={offer.asset} />
            </span>,
          ],
          [payCopy.t('remainingQuantity'), <ExactAmount value={offer.remainingAmount} unit={offer.asset} />],
          [payCopy.t('currentState'), <span lang="zxx">{offer.status.replaceAll('_', ' ')}</span>],
          ...(offer.priceType === 'float'
            ? ([
                [words.t('referenceFactor'), <ExactAmount value={offer.price} unit={words.t('multiplier')} />],
                ...(offer.referencePrice ? [[words.t('referencePrice'), <ExactAmount value={offer.referencePrice} unit={perCoin} />]] : []),
              ] as [string, ReactNode][])
            : []),
        ]}
      />
      <PanelKeys>
        {counterparty}
        <Key variant="quiet" onClick={refresh}>
          {words.t('refresh')}
        </Key>
      </PanelKeys>
    </details>
  );
  return (
    <>
      <SellerFigures record={record} />
      {takes ? (
        <TakeOfferPanel offer={offer} pay={pay} userId={userId} lines={lines} more={more} />
      ) : (
        <DetailLines values={lines(method ? t('outside', { method }) : payCopy.t('noUsableMethodsDeclared'), escrow)} />
      )}
      {verification?.state === 'not_met' ? (
        <div className="app-box" data-testid="p2p-needs-verification">
          <Row
            size="one"
            href={verification.fix ?? '/verification'}
            lead={<Icon name="people" small />}
            name={t('needVerification')}
            chevron
          />
        </div>
      ) : null}
      {takes ? null : <div className="app-p2p-more">{more}</div>}
    </>
  );
}
