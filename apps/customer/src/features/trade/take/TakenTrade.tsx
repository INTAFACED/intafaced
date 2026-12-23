import { coinName } from '@intafaced/contracts/coin-name';
import { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button, ButtonLink } from '@intafaced/ui/lit';
import { DecimalInput, KeyValue, Sheet, Skeleton, type KeyValueRow } from '@intafaced/ui/lit/templates';
import { fmtPct, fmtPrice } from '../../../data';
import { ZERO, dec, fractionDigits, ratio, str, sub } from '../../../data/decimal';
import { askDesk } from '../../../shared/desk-ask';
import { displayAmount, displayCents } from '../../../shared/money';
import { dropSharedTrade } from '../../../shared/shared-trade';
import { uiCopy } from '../../../shared/ui-copy';
import type { DeskParts } from '../screen/futures/desk-parts';
import { lossInCents, sizeFromRisk } from '../screen/futures/risk-strip';
import { exitResultAt } from '../screen/futures/ticket-exits';
import { riskFees, riskSizeText } from '../screen/futures/VenueTicket';
import { futuresVenueCopy } from '../screen/futures/venue-copy';
import { priceStepOf } from '../screen/perps/price-step';
import { useSummit } from '../screen/summit/summit-context';
import { deskName } from '../venue/desk-name';
import { useVenueBest } from '../venue/live-reads';
import { usePublicStep } from '../venue/public-reads';
import { useVenueRead } from '../venue/shared-read';
import { VENUE_POLL_MS, useEventTime, useVenueAccount, useVenueApi, word } from '../venue/VenueKit';
import { venueCopy } from '../venue/venue-copy';
import { onStep, sumDecimals, type VenueMarket } from '../venue-api';
import { unpack, type Claim } from './code';
import { offerOf, type BestRead } from './plan';
import { lookUp, type SharedTrade } from './record';
import { takeCopy } from './take-copy';

type Parts = Pick<DeskParts, 'perps' | 'owner' | 'status' | 'nextStep'>;

const openingOf = (claim: Claim) => new Date(claim.openedAt - 1).toISOString();
const CENT = 2;

export function TakenTrade({ code, parts }: { code: string; parts: Parts }) {
  const { t } = takeCopy.useCopy();
  const ui = uiCopy.useCopy();
  const claim = useMemo(() => unpack(code), [code]);
  const step = usePublicStep();
  // The mark the desk's own order review carries: with it both windows take the review's look.
  const summit = useSummit() || undefined;
  // The one thing to press stays in view under a long trade on a phone.
  const [foot, setFoot] = useState<HTMLElement | null>(null);
  const market = claim && parts.perps.find((one) => one.symbol === claim.market);
  return (
    <Sheet
      open
      title={t('Shared title')}
      description={parts.status.test ? t('Network') : undefined}
      onClose={dropSharedTrade}
      closeLabel={ui.t('closeDialog')}
      closeLang={ui.languageFor('closeDialog')}
      testId="taken-trade"
      footer={<div className="lt-stack" data-order-first={summit} ref={setFoot} />}
    >
      <div className="lt-stack" data-order-first={summit}>
        {claim === null ? (
          <Said title={t('Not on record')} why={t('Not on record why')} />
        ) : step === 'sign-in' ? (
          <div className="lt-stack">
            <p>{t('Sign in why')}</p>
            <ButtonLink tone="primary" href={`/login?redirect=${encodeURIComponent('/trade/futures')}`}>
              {t('Sign in')}
            </ButtonLink>
          </div>
        ) : step !== null ? (
          parts.nextStep
        ) : !market || claim.venue !== parts.status.venue.id ? (
          <Said title={t('Not read')} why={t('Elsewhere')} />
        ) : (
          <Checked key={code} claim={claim} market={market} parts={parts} foot={foot} />
        )}
      </div>
    </Sheet>
  );
}

function Said({ title, why }: { title: string; why: string }) {
  return (
    <div className="lt-stack" role="status">
      <h3 className="lt-panel-title">{title}</h3>
      <p className="lt-hint">{why}</p>
    </div>
  );
}

function Checked({ claim, market, parts, foot }: { claim: Claim; market: VenueMarket; parts: Parts; foot: HTMLElement | null }) {
  const { t } = takeCopy.useCopy();
  const venue = useVenueApi();
  const key = `taken:${claim.owner}:${claim.market}:${claim.openedAt}`;
  const record = useVenueRead((signal) => venue.recordOf(claim.owner, openingOf(claim), false, signal), key, VENUE_POLL_MS);
  const best = useVenueBest(claim.market);
  const looked = useMemo(() => record.data && lookUp(claim, record.data), [claim, record.data]);
  if (looked === null)
    return record.failure ? (
      <Said title={t('Not read')} why={t('Failed')} />
    ) : (
      <div className="lt-stack" role="status" aria-label={t('Reading')}>
        <Skeleton shape="rows" />
      </div>
    );
  if (looked.is === 'not_on_record') return <Said title={t('Not on record')} why={t('Not on record why')} />;
  if (looked.is === 'too_far_back') return <Said title={t('Not read')} why={t('Too far back')} />;
  if (looked.is === 'unread') return <Said title={t('Not read')} why={t('Unread')} />;
  const { trade } = looked;
  return (
    <>
      <Theirs claim={claim} trade={trade} market={market} best={best.data} />
      {trade.closedAt !== null ? null : parts.owner === null ? (
        parts.nextStep
      ) : parts.owner.toLowerCase() === claim.owner ? (
        <p className="lt-hint">{t('Own')}</p>
      ) : (
        <Mine
          claim={claim}
          trade={trade}
          market={market}
          best={best.data}
          bestFailed={best.failure !== null}
          owner={parts.owner}
          builderBps={parts.status.builder?.feeBps ?? null}
          reread={record.reload}
          foot={foot}
        />
      )}
    </>
  );
}

function Theirs({ claim, trade, market, best }: { claim: Claim; trade: SharedTrade; market: VenueMarket; best: BestRead | null }) {
  const { t } = takeCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const time = useEventTime();
  const long = trade.side === 'long';
  const base = deskName(market.baseAsset);
  const amount = (size: string) => `${displayAmount(size)} ${base}`;
  const price = (at: string | null) => fmtPrice(at, market.tickSize);
  // What closing it now would get: the bid for a long, the ask for a short.
  const now = (long ? best?.value.bid : best?.value.ask) ?? null;
  const at = dec(now);
  const entry = dec(trade.entry)!;
  const soFar = at === null ? null : ratio(long ? sub(at, entry) : sub(entry, at), entry);
  const open = trade.closedAt === null;
  const rows: KeyValueRow[] = [
    { label: t('Opened'), value: time(trade.openedAt) },
    { label: t('Size'), value: amount(trade.size) },
    { label: t('Entry'), value: price(trade.entry) },
    ...(open
      ? [
          { label: t('Price now'), value: now === null ? t('Price unread') : price(now) },
          ...(soFar === null ? [] : [{ label: t('Before fees'), value: fmtPct(str(soFar)) }]),
          { label: t('Stop'), value: trade.stop ? price(trade.stop.price) : t('No stop') },
          { label: t('Target'), value: trade.target ? price(trade.target) : t('No target') },
        ]
      : [
          { label: t('Closed'), value: time(trade.closedAt!) },
          { label: t('Exit'), value: price(trade.exit) },
          { label: t(trade.afterFees ? 'After fees' : 'Before fees'), value: fmtPct(trade.result), total: true },
        ]),
  ];
  return (
    <section className="lt-stack" aria-label={t('Their trade')} data-testid="taken-trade-theirs">
      <h3 className="lt-panel-title">
        {t('Their trade')}: {word(v, 'side', trade.side)} {deskName(market.symbol)}
      </h3>
      <KeyValue rows={rows} label={t('Their trade')} />
      {trade.stop?.part ? (
        <p className="lt-note">{t('Stop part', { covers: displayAmount(trade.stop.part.covers), of: amount(trade.stop.part.of) })}</p>
      ) : null}
      {trade.since?.added ? <p className="lt-note">{t('Since added', { size: amount(trade.since.added) })}</p> : null}
      {trade.since?.closed && open ? <p className="lt-note">{t('Since closed', { size: amount(trade.since.closed) })}</p> : null}
      {!open && claim.exit === null ? <p className="lt-note">{t('Got out')}</p> : null}
    </section>
  );
}

interface Terms {
  readonly risk: string;
  readonly ownStop: string;
}

/** What the trade costs the reader: the same sizing as the ticket's, counted from the worst price it may fill at. */
function planOf(trade: SharedTrade, { risk, ownStop }: Terms, market: VenueMarket, best: BestRead | null, builderBps: string | null) {
  const stop = trade.stop?.price ?? ownStop.trim();
  const { side, entry, target } = trade;
  // Without a stop on their side only the way to their target can say that it is too late.
  const theirs = trade.stop?.price ?? (target === null ? null : str(dec(entry)! * 2n - dec(target)!));
  const offer = theirs === null ? null : offerOf({ side, entry, stop: theirs, target, best, market });
  const own = trade.stop !== null || stop === '' ? offer : offerOf({ side, entry, stop, target, best, market });
  const limit = own?.is === 'open' ? own.limit : null;
  if (limit === null || stop === '' || (offer !== null && offer.is !== 'open')) return { offer, own, limit, stop, sized: null };
  const sized = sizeFromRisk({
    risk,
    entry: limit,
    stop,
    mark: market.mark.known ? market.mark.value : null,
    lot: market.lotSize,
    side: side === 'long' ? 'buy' : 'sell',
    fees: riskFees(market, builderBps),
    minNotional: market.minOrderNotional ?? null,
  });
  return { offer, own, limit, stop, sized };
}

const samePlace = (a: SharedTrade, b: SharedTrade) =>
  a.closedAt === b.closedAt && a.size === b.size && a.entry === b.entry && a.stop?.price === b.stop?.price && a.target === b.target;

function Mine({
  claim,
  trade,
  market,
  best,
  bestFailed,
  owner,
  builderBps,
  reread,
  foot,
}: {
  claim: Claim;
  trade: SharedTrade;
  market: VenueMarket;
  best: BestRead | null;
  bestFailed: boolean;
  owner: string;
  builderBps: string | null;
  reread: () => void;
  foot: HTMLElement | null;
}) {
  const { t } = takeCopy.useCopy();
  const f = futuresVenueCopy.useCopy().t;
  const venue = useVenueApi();
  const account = useVenueAccount(owner, { positions: true });
  const [terms, setTerms] = useState<Terms>({ risk: '', ownStop: '' });
  const [checking, setChecking] = useState(false);
  const [notice, setNotice] = useState<'Changed' | 'Not read again' | null>(null);
  const asked = useRef(terms);
  asked.current = terms;
  const type = (next: Partial<Terms>) => {
    setTerms((was) => ({ ...was, ...next }));
    setNotice(null);
  };
  const side = trade.side === 'long' ? 'buy' : 'sell';
  const plan = planOf(trade, terms, market, best, builderBps);
  const mine = account.positions.data?.value ?? null;
  const holds = (list: NonNullable<typeof mine>) => list.some((one) => one.symbol === market.symbol && dec(one.size) !== ZERO);
  if (plan.offer?.is === 'too_late')
    return (
      <div role="status" data-testid="taken-trade-late">
        <Said title={t('Too late')} why={t('Too late why')} />
      </div>
    );
  if (plan.offer?.is === 'no_price' || best === null)
    return (
      <p className="lt-note" role="status">
        {t(bestFailed || best !== null ? 'Price unread' : 'Reading')}
      </p>
    );
  if (mine === null)
    return (
      <p className="lt-note" role="status">
        {t(account.positions.failure ? 'Account unread' : 'Reading')}
      </p>
    );
  if (holds(mine)) return <p className="lt-note">{t('Busy', { symbol: deskName(market.symbol) })}</p>;

  const review = async () => {
    const pressed = asked.current;
    setChecking(true);
    setNotice(null);
    try {
      const [record, price, positions] = await Promise.all([
        venue.recordOf(claim.owner, openingOf(claim), true),
        venue.bestPrices(market.symbol),
        venue.positions(owner),
      ]);
      if (!record.ok || !price.ok || !positions.ok) return setNotice('Not read again');
      const looked = lookUp(claim, record.data);
      if (looked.is === 'unread') return setNotice('Not read again');
      const now = looked.is === 'trade' ? planOf(looked.trade, pressed, market, price.data, builderBps) : null;
      if (
        looked.is !== 'trade' ||
        !samePlace(looked.trade, trade) ||
        asked.current !== pressed ||
        !now?.sized?.ok ||
        now.limit === null ||
        holds(positions.data.value)
      ) {
        reread();
        account.reload();
        return setNotice('Changed');
      }
      dropSharedTrade();
      askDesk({
        kind: 'order',
        symbol: market.symbol,
        side,
        price: now.limit,
        take: { risk: pressed.risk, stop: now.stop, target: trade.target },
      });
    } finally {
      setChecking(false);
    }
  };

  const { sized, limit } = plan;
  const asset = coinName(market.quoteAsset);
  const stepOff = trade.stop === null && plan.stop !== '' && !onStep(plan.stop, priceStepOf(market, plan.stop));
  const stopNear = trade.stop === null && plan.stop !== '' && plan.own?.is === 'too_late';
  const price = (at: string) => fmtPrice(at, market.tickSize);
  const fees = riskFees(market, builderBps);
  const withOurs = (bps: string | null) => (bps === null || builderBps === null ? null : sumDecimals([bps, builderBps]));
  const gain =
    trade.target === null || !sized?.ok || limit === null
      ? null
      : exitResultAt(trade.target, {
          side,
          entry: limit,
          size: sized.size,
          entryFeeBps: withOurs(fees.venueInBps),
          exitFeeBps: withOurs(fees.venueOutBps),
          stepAt: (at) => at,
        });
  const refusal =
    terms.risk.trim() === '' || stepOff || !sized || sized.ok || sized.reason === 'no_stop' || sized.reason === 'no_risk'
      ? null
      : riskSizeText(f, sized.reason === 'fee_unread' ? { ok: false, reason: 'fee_unpublished' } : sized, market, side);
  const rows: KeyValueRow[] =
    sized?.ok && limit !== null
      ? [
          { label: t('Size'), value: `${displayAmount(sized.size)} ${deskName(market.baseAsset)}` },
          {
            label: t('Loss at stop'),
            value: `${displayCents(lossInCents(sized.lossAtStop, terms.risk))} ${asset}`,
            total: true,
          },
          ...(gain?.money ? [{ label: t('Gain at target'), value: `${displayCents(gain.money)} ${asset}` }] : []),
          { label: t(side === 'buy' ? 'Worst price' : 'Worst price short'), value: price(limit) },
        ]
      : [];
  const same = trade.stop ? (trade.target ? 'Same exits' : 'Same stop') : trade.target ? 'Same target' : null;
  return (
    <section className="lt-stack" aria-label={t('Your trade')} data-testid="taken-trade-mine">
      <h3 className="lt-panel-title">{t('Your trade')}</h3>
      {trade.stop === null ? (
        <>
          <p className="lt-note">{t('No stop said')}</p>
          <DecimalInput
            label={t('Own stop')}
            value={terms.ownStop}
            onValueChange={(ownStop) => type({ ownStop })}
            precision={fractionDigits(market.tickSize) ?? CENT}
            unit={asset}
            error={
              stepOff
                ? t('Stop step', { step: priceStepOf(market, plan.stop) })
                : stopNear
                  ? t(side === 'buy' ? 'Stop below' : 'Stop above', { price: price(trade.entry) })
                  : undefined
            }
          />
        </>
      ) : null}
      <DecimalInput
        label={t('Lose')}
        value={terms.risk}
        onValueChange={(risk) => type({ risk })}
        precision={CENT}
        unit={asset}
        data-autofocus=""
      />
      {rows.length > 0 ? (
        <>
          <KeyValue rows={rows} label={t('Your trade')} />
          <p className="lt-note">
            {same ? `${t(same)} ` : null}
            {t('Gap')}
          </p>
        </>
      ) : null}
      {foot &&
        createPortal(
          <>
            <p className="lt-note" role="status">
              {checking ? t('Reading again') : notice ? t(notice) : (refusal ?? '')}
            </p>
            <div className="lt-row">
              <Button tone="primary" busy={checking} disabled={!sized?.ok || stepOff || checking} onClick={() => void review()}>
                {t('Review')}
              </Button>
            </div>
          </>,
          foot,
        )}
    </section>
  );
}
