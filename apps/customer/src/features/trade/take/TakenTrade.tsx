import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button, ButtonLink } from '@intafaced/ui/lit';
import { DecimalInput, KeyValue, Sheet, Skeleton, type KeyValueRow } from '@intafaced/ui/lit/templates';
import { fmtPct, fmtPrice } from '../../../data';
import { ZERO, dec, fractionDigits, ratio, str, sub } from '../../../data/decimal';
import { askedNow } from '../../../shared/asked-now';
import { askDesk } from '../../../shared/desk-ask';
import { displayAmount, displayCents } from '../../../shared/money';
import { practiceCopy } from '../../../shared/practice-copy';
import { dropSharedTrade } from '../../../shared/shared-trade';
import { uiCopy } from '../../../shared/ui-copy';
import type { DeskParts } from '../screen/futures/desk-parts';
import { positionCopy } from '../screen/futures/position-copy';
import { lossInCents, riskFees, sizeFromRisk } from '../screen/futures/risk-strip';
import { exitResultAt } from '../screen/futures/ticket-exits';
import { riskSizeText } from '../screen/futures/VenueTicket';
import { futuresVenueCopy } from '../screen/futures/venue-copy';
import { priceStepOf } from '../screen/perps/price-step';
import { useSummit } from '../screen/summit/summit-context';
import { deskName } from '../venue/desk-name';
import { useVenueBest } from '../venue/live-reads';
import { usePublicStep } from '../venue/public-reads';
import { useVenueRead } from '../venue/shared-read';
import { VENUE_POLL_MS, useEventTime, useVenueAccount, useVenueApi, word } from '../venue/VenueKit';
import { venueCopy } from '../venue/venue-copy';
import { moneyUnit } from '../venue/venue-fill-result';
import { onStep, sumDecimals, type VenueMarket } from '../venue-api';
import { foundOf, isLink, isMine, type Found } from './found';
import { readIdea } from './idea';
import { samePlace, termsOf, type BestRead } from './plan';
import type { SharedTrade } from './record';
import { takeCopy } from './take-copy';

type Parts = Pick<DeskParts, 'perps' | 'owner' | 'status' | 'nextStep'>;

const CENT = 2;

export function TakenTrade({ code, parts }: { code: string; parts: Parts }) {
  const { t } = takeCopy.useCopy();
  const ui = uiCopy.useCopy();
  const p = practiceCopy.useCopy();
  const step = usePublicStep();
  // The mark the desk's own order review carries: with it both windows take the review's look.
  const summit = useSummit() || undefined;
  // Somebody's record is for who signed in. A link that names nobody has nothing to hide, so everybody sees what it says.
  const plain = readIdea(code) !== null;
  // The one thing to press stays in view under a long trade on a phone.
  const [foot, setFoot] = useState<HTMLElement | null>(null);
  return (
    <Sheet
      open
      title={t('Shared title')}
      description={parts.status.venue.practice ? p.t('means') : parts.status.test ? t('Network') : undefined}
      onClose={dropSharedTrade}
      closeLabel={ui.t('closeDialog')}
      closeLang={ui.languageFor('closeDialog')}
      testId="taken-trade"
      footer={<div className="lt-stack" data-order-first={summit} ref={setFoot} />}
    >
      <div className="lt-stack" data-order-first={summit}>
        {!isLink(code) ? (
          <Said title={t('Not on record')} why={t('Not on record why')} />
        ) : plain ? (
          <Checked key={code} code={code} parts={parts} foot={foot} />
        ) : step === 'sign-in' ? (
          <SignIn why={t('Sign in why')} />
        ) : step !== null ? (
          parts.nextStep
        ) : (
          <Checked key={code} code={code} parts={parts} foot={foot} />
        )}
      </div>
    </Sheet>
  );
}

function SignIn({ why }: { why: string }) {
  const { t } = takeCopy.useCopy();
  return (
    <div className="lt-stack">
      <p>{why}</p>
      <ButtonLink tone="primary" href={`/login?redirect=${encodeURIComponent('/trade/futures')}`}>
        {t('Sign in')}
      </ButtonLink>
    </div>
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

const WHY = {
  too_far_back: 'Too far back',
  unread: 'Unread',
  elsewhere: 'Elsewhere',
  old_network: 'Old network',
} as const;

function Checked({ code, parts, foot }: { code: string; parts: Parts; foot: HTMLElement | null }) {
  const { t } = takeCopy.useCopy();
  const venue = useVenueApi();
  const here = parts.status.venue.id;
  const record = useVenueRead((signal) => foundOf(venue, code, { here, fresh: false, signal }), `taken:${here}:${code}`, VENUE_POLL_MS);
  const found = record.data;
  if (found === null)
    return record.failure ? (
      <Said title={t('Not read')} why={t('Failed')} />
    ) : (
      <div className="lt-stack" role="status" aria-label={t('Reading')}>
        <Skeleton shape="rows" />
      </div>
    );
  if (found.is === 'not_on_record') return <Said title={t('Not on record')} why={t('Not on record why')} />;
  if (found.is !== 'trade') return <Said title={t('Not read')} why={t(WHY[found.is])} />;
  const market = parts.perps.find((one) => one.symbol === found.trade.market);
  if (!market) return <Said title={t('Not read')} why={t('Elsewhere')} />;
  return <Shown code={code} found={found} market={market} parts={parts} foot={foot} reread={record.reload} />;
}

type FoundTrade = Extract<Found, { is: 'trade' }>;

function Shown({
  code,
  found,
  market,
  parts,
  foot,
  reread,
}: {
  code: string;
  found: FoundTrade;
  market: VenueMarket;
  parts: Parts;
  foot: HTMLElement | null;
  reread: () => void;
}) {
  const { t } = takeCopy.useCopy();
  const best = useVenueBest(market.symbol);
  const step = usePublicStep();
  const { trade } = found;
  const plain = readIdea(code) !== null;
  return (
    <>
      <Theirs found={found} market={market} best={best.data} reading={best.data === null && best.failure === null} plain={plain} />
      {trade.closedAt !== null ? null : step === 'sign-in' ? (
        <SignIn why={t('Sign in to take')} />
      ) : step !== null ? (
        parts.nextStep
      ) : isMine(found, parts.owner) ? (
        <p className="lt-hint">{t('Own')}</p>
      ) : parts.owner === null ? (
        parts.nextStep
      ) : (
        <Mine
          code={code}
          trade={trade}
          plain={plain}
          market={market}
          best={best.data}
          bestFailed={best.failure !== null}
          owner={parts.owner}
          status={parts.status}
          reread={reread}
          foot={foot}
        />
      )}
    </>
  );
}

/** `plain`: the link holds only prices, so nobody knows its size, when it was opened, or whether it still is. */
function Theirs({
  found,
  market,
  best,
  reading,
  plain,
}: {
  found: FoundTrade;
  market: VenueMarket;
  best: BestRead | null;
  reading: boolean;
  plain: boolean;
}) {
  const { trade } = found;
  const { t } = takeCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const time = useEventTime();
  const late = positionCopy.useCopy().t('Stop late');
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
    ...(plain
      ? []
      : [
          { label: t('Opened'), value: time(trade.openedAt) },
          { label: t('Size'), value: amount(trade.size) },
        ]),
    { label: t('Entry'), value: price(trade.entry) },
    ...(open
      ? [
          { label: t('Price now'), value: now !== null ? price(now) : reading ? '…' : t('Price unread') },
          ...(soFar === null ? [] : [{ label: t('Before fees'), value: fmtPct(str(soFar)) }]),
          {
            label: t('Stop'),
            value: trade.stop
              ? `${price(trade.stop.price)}${trade.stop.late ? ` · ${late}` : ''}`
              : t(plain ? 'No stop in link' : 'No stop'),
          },
          { label: t('Target'), value: trade.target ? price(trade.target) : t(plain ? 'No target in link' : 'No target') },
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
      {plain ? <p className="lt-note">{t('Only prices')}</p> : null}
      {trade.stop?.part ? (
        <p className="lt-note">{t('Stop part', { covers: displayAmount(trade.stop.part.covers), of: amount(trade.stop.part.of) })}</p>
      ) : null}
      {trade.since?.added ? <p className="lt-note">{t('Since added', { size: amount(trade.since.added) })}</p> : null}
      {trade.since?.closed && open ? <p className="lt-note">{t('Since closed', { size: amount(trade.since.closed) })}</p> : null}
      {found.gotOut ? <p className="lt-note">{t('Got out')}</p> : null}
    </section>
  );
}

interface Terms {
  readonly risk: string;
  readonly ownStop: string;
}

/** What the trade costs the reader: the same sizing as the ticket's, counted from the worst price it may fill at. */
function planOf(trade: SharedTrade, { risk, ownStop }: Terms, market: VenueMarket, best: BestRead | null, builderBps: string | null) {
  const terms = termsOf(trade, ownStop, market, best);
  const { limit, stop } = terms;
  const { side } = trade;
  if (limit === null || stop === '') return { ...terms, sized: null };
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
  return { ...terms, sized };
}

function Mine({
  code,
  trade,
  plain,
  market,
  best,
  bestFailed,
  owner,
  status,
  reread,
  foot,
}: {
  code: string;
  trade: SharedTrade;
  plain: boolean;
  market: VenueMarket;
  best: BestRead | null;
  bestFailed: boolean;
  owner: string;
  status: Parts['status'];
  reread: () => void;
  foot: HTMLElement | null;
}) {
  const { t } = takeCopy.useCopy();
  const f = futuresVenueCopy.useCopy().t;
  const venue = useVenueApi();
  const builderBps = status.builder?.feeBps ?? null;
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
  if (plan.offer?.is === 'too_late' || plan.offer?.is === 'stop_at_entry')
    return (
      <div role="status" data-testid="taken-trade-late">
        <Said title={t('Too late')} why={t(plan.offer.is === 'too_late' ? 'Too late why' : 'Stop at entry why')} />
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
    const wanted = askedNow();
    setChecking(true);
    setNotice(null);
    try {
      const [record, price, positions] = await Promise.all([
        foundOf(venue, code, { here: status.venue.id, fresh: true }),
        venue.bestPrices(market.symbol),
        venue.positions(owner),
      ]);
      if (!record.ok || !price.ok || !positions.ok) return setNotice('Not read again');
      const looked = record.data;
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
      if (!wanted()) return;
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
  const asset = moneyUnit(market.quoteAsset);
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
          <p className="lt-note">{t(plain ? 'No stop came' : 'No stop said')}</p>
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
