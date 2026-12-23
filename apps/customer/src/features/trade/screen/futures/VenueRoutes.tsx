import { useState, type ReactNode } from 'react';
import { navigate } from '../../../../app/location';
import { Button } from '@intafaced/ui/lit';
import { Sheet } from '@intafaced/ui/lit/templates';
import { useMounted } from '../../../../shared/outside';
import { uiCopy } from '../../../../shared/ui-copy';
import { displayAmount, parseAmount } from '../../../../shared/money';
import { amountAtStep, averageAtStep } from '../../venue/own-step';
import { useVenueRead } from '../../venue/shared-read';
import {
  draftId,
  keys,
  leverageTimes,
  sumDecimals,
  type MarketVenue,
  type OrderIntent,
  type RouteCost,
  type RoutePreview,
  type VenueMarginMode,
  type VenueUp,
} from '../../venue-api';
import {
  AsOfLine,
  Known,
  KnownAmount,
  OutcomeLine,
  VENUE_POLL_MS,
  useAsOfText,
  useVenueApi,
  type ActionResult,
  type RunAction,
  UnsentNote,
} from '../../venue/VenueKit';
import { futuresRoutesCopy } from './routes-copy';
import { BuilderFeeAmount, carriesBuilderFee } from '../../venue/VenueReview';
import { approvalAtConfirm, approvalState } from './venue-routes-logic';
import { useChecklistHold } from './PreTradeChecklist';
import type { Checklist } from './pre-trade-checklist';
import { useOpeningHolds } from './OpeningHolds';
import type { ProjectedVenueTier } from './venue-risk-logic';
import { useLeverageReview, type LeverageAsk } from './leverage-review';
import { DailyLossRefused, dailyLossRefusal } from '../../risk/DailyLossParts';
import { CooldownRefused } from '../../risk/CooldownParts';
import {
  coolDownRefusal,
  tradeLimitRefusal,
  type CoolDownView,
  type CountedDailyLoss,
  type TradeLimitView,
} from '../../risk/daily-loss-source';
import { TradeLimitRefused } from '../../risk/TradeLimitParts';
import { PracticeMark } from '../../../../shared/PracticeMark';
import { useKeyboardStart, useStood, type Unsent } from '../../venue/keyboard-start';
import { deskName } from '../../venue/desk-name';

const depthOf = (levels: readonly { amount: string }[]) => sumDecimals(levels.map((l) => l.amount));

function useHealthText() {
  const { t } = futuresRoutesCopy.useCopy();
  const asOf = useAsOfText();
  return (v: MarketVenue) =>
    v.health.state === 'up'
      ? t('Venue up')
      : t('Venue down since', { since: asOf(v.health.since), reason: v.health.reason ?? t('No reason given') });
}

function useMarketVenues(owner: string, symbol: string, side: 'buy' | 'sell') {
  const venue = useVenueApi();
  return useVenueRead((signal) => venue.marketVenues(symbol, owner, side, signal), `routes:${owner}:${symbol}:${side}`, VENUE_POLL_MS);
}

export function VenueRoutes({
  symbol,
  owner,
  side,
  run,
  leverage,
}: {
  symbol: string;
  owner: string;
  side: 'buy' | 'sell';
  run: RunAction;
  leverage: { leverageBps: number; marginMode: VenueMarginMode } | null;
}) {
  const { t } = futuresRoutesCopy.useCopy();
  const read = useMarketVenues(owner, symbol, side);
  const health = useHealthText();
  const venues = read.data?.venues ?? [];
  return (
    <section className="lt-panel" aria-label={t('Venues')} data-testid="venue-routes">
      <h2 className="lt-panel-title">{t('Venues')}</h2>
      <p className="lt-quiet">{t('Venues lead')}</p>
      {read.failure ? (
        <p className="lt-callout lt-callout-bad" role="alert" data-testid="venue-routes-error">
          {t('Venues read failed', { detail: read.failure.message })}{' '}
          <Button tone="secondary" onClick={read.reload}>
            {t('Read again')}
          </Button>
        </p>
      ) : null}
      {!read.data && !read.failure ? <p className="lt-quiet">{t('Reading venues')}</p> : null}
      {read.data && venues.every((v) => v.listed === false) ? (
        <p data-testid="venue-routes-empty">{t('No venue lists', { symbol: deskName(symbol) })}</p>
      ) : null}
      {venues.length > 0 ? (
        <div className="lt-table-scroll" tabIndex={0} role="region" aria-label={t('Venues')}>
          <table className="lt-table lt-table-dense">
            <thead>
              <tr>
                <th scope="col">{t('Venue')}</th>
                <th scope="col">{t('State')}</th>
                <th scope="col">{t('Best bid')}</th>
                <th scope="col">{t('Best ask')}</th>
                <th scope="col">{t('Depth shown')}</th>
                <th scope="col">{t('Venue fees')}</th>
                <th scope="col">{t('Our builder fee')}</th>
                <th scope="col">{t('Your account')}</th>
              </tr>
            </thead>
            <tbody>
              {venues.map((v, i) => (
                <tr key={v.venueId ?? `unreachable-${i}`} data-venue={v.venueId ?? ''} data-state={v.health.state} data-account={v.account}>
                  <td data-cell="venue">{v.displayName ?? t('Venue not reached')}</td>
                  <td data-cell="state">{health(v)}</td>
                  {v.listed === false ? (
                    <td colSpan={6} data-cell="not-listed">
                      {t('Not listed here', { symbol: deskName(symbol) })}
                    </td>
                  ) : (
                    <>
                      <td className="lt-num" data-cell="bid">
                        {v.book?.value.bids[0]
                          ? t('Level', {
                              price: displayAmount(v.book.value.bids[0].price),
                              amount: displayAmount(v.book.value.bids[0].amount),
                            })
                          : t('None')}
                      </td>
                      <td className="lt-num" data-cell="ask">
                        {v.book?.value.asks[0]
                          ? t('Level', {
                              price: displayAmount(v.book.value.asks[0].price),
                              amount: displayAmount(v.book.value.asks[0].amount),
                            })
                          : t('None')}
                      </td>
                      <td className="lt-num" data-cell="depth">
                        {v.book
                          ? t('Depth', {
                              bids: displayAmount(depthOf(v.book.value.bids)),
                              asks: displayAmount(depthOf(v.book.value.asks)),
                              base: deskName(v.market?.baseAsset ?? ''),
                            })
                          : t('None')}
                      </td>
                      <td data-cell="fees">
                        {v.market ? (
                          <>
                            <span data-fee="maker">
                              {t('Maker')} <Known value={v.market.makerFeeBps} render={(x) => t('Bps', { bps: displayAmount(x) })} />
                            </span>
                            {' · '}
                            <span data-fee="taker">
                              {t('Taker')} <Known value={v.market.takerFeeBps} render={(x) => t('Bps', { bps: displayAmount(x) })} />
                            </span>
                          </>
                        ) : (
                          t('None')
                        )}
                      </td>
                      <td data-cell="builder-fee">
                        {!v.builderFee
                          ? t('None')
                          : !v.builderFee.published
                            ? t('Builder fee blank')
                            : v.builderFee.carries
                              ? t('Bps', { bps: displayAmount(v.builderFee.feeBps) })
                              : t('Builder none spot buy')}
                      </td>
                      <td data-cell="account">
                        {v.account === 'signable' ? (
                          <>
                            {t('You can sign here')}
                            {v.venueId && v.market?.kind === 'perpetual' ? (
                              <VenueLeverage venueId={v.venueId} symbol={symbol} owner={owner} run={run} leverage={leverage} />
                            ) : null}
                          </>
                        ) : v.account === 'connect' ? (
                          <>
                            {t('Connect to use')}{' '}
                            <a
                              className="lt-link"
                              href="/wallet"
                              onClick={(e) => {
                                e.preventDefault();
                                navigate('/wallet');
                              }}
                            >
                              {t('How to connect')}
                            </a>
                          </>
                        ) : (
                          t('Account not read')
                        )}
                      </td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <AsOfLine asOf={read.data?.at ?? null} />
    </section>
  );
}

function VenueLeverage({
  venueId,
  symbol,
  owner,
  run,
  leverage,
}: {
  venueId: string;
  symbol: string;
  owner: string;
  run: RunAction;
  leverage: { leverageBps: number; marginMode: VenueMarginMode } | null;
}) {
  const { t } = futuresRoutesCopy.useCopy();
  const venue = useVenueApi();
  const set = useVenueRead((signal) => venue.leverage(owner, symbol, signal, venueId), `lev:${venueId}:${owner}:${symbol}`, VENUE_POLL_MS);
  const [result, setResult] = useState<ActionResult | null>(null);
  const now = set.data?.value ?? null;
  const same = now && leverage && now.leverageBps === leverage.leverageBps && now.marginMode === leverage.marginMode;
  const review = useLeverageReview({ owner, symbol, venueId, mayHold: true, sign });
  async function sign({ leverageBps, marginMode }: LeverageAsk) {
    setResult(
      await run(
        { kind: 'update_leverage', symbol, leverageBps, marginMode },
        { actionKey: keys.leverage(owner, symbol, marginMode, leverageBps, `route-${venueId}`), venueId },
      ).catch((): ActionResult => ({ kind: 'unknown', clientOrderId: null, nonce: null })),
    );
    set.reload();
  }
  return (
    <span data-testid="venue-route-leverage" data-venue={venueId}>
      {' · '}
      {now
        ? t('Leverage here', { times: String(leverageTimes(now.leverageBps)), mode: now.marginMode })
        : set.data
          ? t('Leverage not set here')
          : ''}
      {!same && leverage ? (
        <>
          {' '}
          <Button tone="secondary" disabled={review.busy} onClick={() => review.ask(leverage)}>
            {t('Set leverage here', { times: String(leverageTimes(leverage.leverageBps)), mode: leverage.marginMode })}
          </Button>
        </>
      ) : null}
      {review.sheet}
      {review.problem ? <span role="alert">{review.problem}</span> : null}
      <OutcomeLine result={result} owner={owner} venueId={venueId} />
    </span>
  );
}

type RoutesT = ReturnType<typeof futuresRoutesCopy.useCopy>['t'];

function routeWhy(t: RoutesT, route: RoutePreview): string {
  const chosen = route.chosen;
  if (!chosen) return t('Why none');
  const next = route.others[0];
  const quote = route.quoteAsset ?? '';
  const total = (c: RouteCost) => `${displayAmount(c.total)} ${quote}`;
  const shortAtShown =
    next && next.shownBest && parseAmount(next.shownBest.amount) < parseAmount(route.amount)
      ? t('Why shown depth', {
          venue: next.displayName,
          shown: displayAmount(next.shownBest.amount),
          size: displayAmount(route.amount),
          price: displayAmount(next.shownBest.price),
        })
      : '';
  let why: string;
  switch (route.reason) {
    case 'only_venue':
      why = t('Why only', { venue: chosen.displayName });
      break;
    case 'fills_whole':
      why = t('Why fills whole', { venue: chosen.displayName });
      break;
    case 'fills_most':
      why = t('Why fills most', { venue: chosen.displayName, fills: displayAmount(chosen.cost.fillsNow ?? '0') });
      break;
    case 'lowest_cost':
      why =
        route.side === 'buy'
          ? t('Why lowest cost', {
              venue: chosen.displayName,
              total: total(chosen.cost),
              other: next?.displayName ?? '',
              otherTotal: next ? total(next) : '',
            })
          : t('Why most proceeds', {
              venue: chosen.displayName,
              total: total(chosen.cost),
              other: next?.displayName ?? '',
              otherTotal: next ? total(next) : '',
            });
      break;
    default:
      why = t('Why tie', { venue: chosen.displayName });
  }
  const unknown = chosen.cost.unknownFees.length > 0 ? ` ${t('Why fee not known')}` : '';
  return `${shortAtShown}${shortAtShown ? ' ' : ''}${why}${unknown}`;
}

type Step = 'review' | 'approval' | 'declined';

const reveal = (el: HTMLElement | null) => el?.scrollIntoView?.({ block: 'nearest' });

function approvalLimit(result: ActionResult | null): string | null {
  if (result?.kind === 'refused' && result.code === 'trade.venue.builder_approval_limit') return result.message;
  if (result?.kind === 'outcome' && !result.outcome.accepted && result.outcome.refusal.code === 'builder_approval_limit')
    return result.outcome.refusal.detail;
  return null;
}

export function RoutedReview({
  expiryNotice,
  priceNotice,
  unsettled = false,
  priceExpired,
  byKey = false,
  warned = false,
  unsent = 'read first',
  title,
  route,
  intent,
  tick,
  size,
  rows,
  figures,
  status,
  owner,
  run,
  resend,
  confirmLabel,
  checklist,
  dailyLoss = null,
  coolDown = null,
  tradeLimit = null,
  tier = null,
  onFeeApprovedLate,
  onSent,
  onClose,
  after,
}: {
  title: string;
  route: RoutePreview;
  expiryNotice?: string | null;
  priceNotice?: ReactNode;
  unsettled?: boolean;
  priceExpired?: () => boolean;
  /** Enter on a typed line opened it, so the next Enter sends, as soon as nothing in it has to be read or ticked first (`warned`). */
  byKey?: boolean;
  warned?: boolean;
  /** What it says to an Enter that is not on the send button: why nothing was sent, or null once something was. */
  unsent?: Unsent | null;
  intent: OrderIntent;
  tick: string;
  size?: ReactNode;
  rows?: ReactNode;
  figures?: ReactNode;
  status: VenueUp;
  owner: string;
  run: RunAction;
  resend: (intent: OrderIntent, opts: { venueId?: string }) => Promise<ActionResult>;
  confirmLabel: string;
  checklist: Checklist;
  dailyLoss?: CountedDailyLoss | null;
  coolDown?: CoolDownView | null;
  tradeLimit?: TradeLimitView | null;
  tier?: ProjectedVenueTier | 'unread' | null;
  onFeeApprovedLate?: () => void;
  onSent: (result: ActionResult) => void;
  onClose: () => void;
  after?: ReactNode;
}) {
  const { t } = futuresRoutesCopy.useCopy();
  const venue = useVenueApi();
  const chosen = route.chosen;
  const p = chosen?.preview.value ?? null;
  const carries = p ? carriesBuilderFee(p) : false;
  const approval = useVenueRead(
    (signal) => (chosen && carries ? venue.builderFeeApproval(owner, signal, chosen.venueId) : Promise.resolve(null)),
    `route-approval:${chosen?.venueId ?? ''}:${owner}`,
    VENUE_POLL_MS,
  );
  const [step, setStep] = useState<Step>('review');
  const [busy, setBusy] = useState(false);
  const [approving, setApproving] = useState<ActionResult | null>(null);
  const [approvalDraft] = useState(() => draftId());
  const [result, setResult] = useState<ActionResult | null>(null);
  const open = useMounted();
  const hold = useChecklistHold(checklist, intent);
  const lossRefused = result?.kind === 'refused' ? dailyLossRefusal(result.code) : null;
  const holds = useOpeningHolds({
    symbol: intent.symbol,
    venue: chosen?.displayName ?? status.venue.displayName,
    reduceOnly: intent.reduceOnly,
    tier,
    leverageBps: p?.perpetual?.leverageBps ?? null,
    dailyLoss,
    coolDown,
    tradeLimit,
  });
  const fee = status.builder?.feeBps ?? null;
  const approvedAmount = approval.data && 'value' in approval.data ? approval.data.value : null;
  const approvalNow = approvalState(carries, fee, { approved: approvedAmount, failed: approval.failure !== null });
  const approved = approvalNow === 'not_needed' || approvalNow === 'approved';

  async function order() {
    if (!chosen || priceExpired?.()) return;
    const answer = await run(intent, { venueId: chosen.venueId });
    setResult(answer);
    onSent(answer);
  }

  async function confirm() {
    if (!chosen || busy || holds.waits || priceExpired?.()) return;
    if (hold.held()) return;
    setBusy(true);
    try {
      if (!approved) {
        const now = await approvalAtConfirm(carries, fee, approvalNow, () => venue.builderFeeApproval(owner, undefined, chosen.venueId));
        approval.reload();
        if (now !== 'approved' && now !== 'not_needed') {
          setStep('approval');
          return;
        }
      }
      await order();
    } finally {
      setBusy(false);
    }
  }

  async function approve() {
    if (!chosen || !status.builder || busy || priceExpired?.()) return;
    setBusy(true);
    try {
      const answer = await run(
        { kind: 'approve_builder_fee', builder: status.builder.address, maxFeeBps: status.builder.feeBps },
        {
          actionKey: keys.builderApproval(owner, status.builder.address, status.builder.feeBps, chosen.venueId, approvalDraft),
          venueId: chosen.venueId,
          resendLostWithSameSignature: true,
        },
      );
      setApproving(answer);
      approval.reload();
      if (answer.kind === 'outcome' && answer.outcome.accepted && open.current) {
        setStep('review');
        if (priceExpired?.()) return onFeeApprovedLate?.();
        await order();
      }
    } finally {
      setBusy(false);
    }
  }

  async function sendAgain() {
    if (!chosen || busy) return;
    setBusy(true);
    try {
      const answer = await resend(intent, { venueId: chosen.venueId });
      setResult(answer);
      onSent(answer);
    } finally {
      setBusy(false);
    }
  }

  const filled = result?.kind === 'outcome' && result.outcome.accepted ? result.outcome : null;
  const { t: ui, languageFor: uiLanguage } = uiCopy.useCopy();
  const blocked =
    busy ||
    unsettled ||
    !!expiryNotice ||
    holds.waits ||
    step === 'approval' ||
    approvalNow === 'reading' ||
    (result !== null && result.kind !== 'rejected' && result.kind !== 'wallet_failed');
  const stood = useStood(byKey);
  // Once it was answered, another Enter must neither send again nor close it before the answer is read.
  const start = useKeyboardStart(
    byKey,
    stood && !blocked && !warned && !holds.asks && hold.ticks === null && approved && chosen !== null && result === null,
    () => (busy || chosen === null || result !== null ? null : stood ? unsent : 'too early'),
  );
  return (
    <Sheet
      open
      title={title}
      mark={<PracticeMark />}
      onClose={onClose}
      closeLabel={ui('closeDialog')}
      closeLang={uiLanguage('closeDialog')}
    >
      <section data-testid="venue-route-review" className="lt-stack" {...start.review}>
        {!chosen ? (
          <div role="alert" data-testid="venue-route-none">
            <p className="lt-callout lt-callout-bad">{t('Why none')}</p>
            <ul>
              {route.excluded.map((e, i) => (
                <li key={e.venueId ?? i} data-venue={e.venueId ?? ''} data-code={e.code}>
                  {t('Excluded', { venue: e.displayName ?? t('Venue not reached'), detail: e.detail })}
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <>
            {step === 'approval' && status.builder ? (
              <section
                role="dialog"
                aria-label={t('Approve builder fee')}
                data-testid="venue-route-approval"
                className="lt-stack"
                ref={reveal}
              >
                <h3>{t('Approve builder fee')}</h3>
                <p data-line="approval-words">
                  {t('Approval words', { venue: chosen.displayName, bps: displayAmount(status.builder.feeBps) })}
                </p>
                <p data-line="approval-public">{t('Approval public words', { venue: chosen.displayName })}</p>
                <Button tone="primary" disabled={busy || unsettled || !!expiryNotice} onClick={() => void approve()}>
                  {t('Approve in wallet')}
                </Button>{' '}
                <Button
                  tone="secondary"
                  disabled={busy}
                  onClick={() => {
                    setStep('declined');
                  }}
                >
                  {t('Decline')}
                </Button>
                {approvalLimit(approving) ? (
                  <p className="lt-callout lt-callout-bad" role="alert" data-testid="venue-route-approval-limit" ref={reveal}>
                    {t('Approval limit words', { venue: chosen.displayName, detail: approvalLimit(approving) ?? '' })}
                  </p>
                ) : (
                  <OutcomeLine result={approving} owner={owner} venueId={chosen.venueId} approval={{}} />
                )}
              </section>
            ) : null}
            <dl className="lt-kv">
              <div>
                <dt>{t('Routed to')}</dt>
                <dd data-line="route-venue" data-venue={chosen.venueId}>
                  {chosen.displayName}
                </dd>
              </div>
              {size}
              {rows}
              <div>
                <dt>{t('Expected fill')}</dt>
                <dd className="lt-num" data-line="route-fill">
                  {chosen.cost.fillsNow === null
                    ? t('Not known')
                    : chosen.cost.averagePrice === null
                      ? t('Fills none now')
                      : t('Fills at', {
                          fills: displayAmount(chosen.cost.fillsNow),
                          size: displayAmount(route.amount),
                          price: averageAtStep(chosen.cost.averagePrice, [tick]),
                        })}
                </dd>
              </div>
              <div>
                <dt>{t('Venue fee')}</dt>
                <dd className="lt-num" data-line="venue-fee">
                  <KnownAmount value={p!.venueFee} />
                </dd>
              </div>
              <div>
                <dt>{t('Our builder fee')}</dt>
                <dd className="lt-num" data-line="builder-fee">
                  <BuilderFeeAmount preview={p!} />
                </dd>
              </div>
              <div>
                <dt>{p?.perpetual ? t('Expected value') : route.side === 'buy' ? t('Expected cost') : t('Expected proceeds')}</dt>
                <dd className="lt-num" data-line="route-total">
                  {amountAtStep(chosen.cost.total, route.quoteAsset ?? '')} {route.quoteAsset}
                  {chosen.cost.unknownFees.length > 0 ? ` (${t('Known fees only')})` : ''}
                </dd>
              </div>
              {figures}
              <div>
                <dt>{t('Why this venue')}</dt>
                <dd data-line="route-why">{routeWhy(t, route)}</dd>
              </div>
              <div>
                <dt>{t('Sent once')}</dt>
                <dd data-line="client-id" data-order-key={intent.clientOrderKey}>
                  {t('Sent once line')}
                </dd>
              </div>
            </dl>
            {route.others.length > 0 || route.excluded.length > 0 ? (
              <ul aria-label={t('Other venues')} data-testid="venue-route-others">
                {route.others.map((o) => (
                  <li key={o.venueId} data-venue={o.venueId}>
                    {t('Other venue', {
                      venue: o.displayName,
                      fills: o.fillsNow === null ? t('Not known') : displayAmount(o.fillsNow),
                      size: displayAmount(route.amount),
                      total: `${amountAtStep(o.total, route.quoteAsset ?? '')} ${route.quoteAsset ?? ''}`,
                    })}
                  </li>
                ))}
                {route.excluded.map((e, i) => (
                  <li key={e.venueId ?? `x${i}`} data-venue={e.venueId ?? ''} data-code={e.code}>
                    {t('Excluded', { venue: e.displayName ?? t('Venue not reached'), detail: e.detail })}
                  </li>
                ))}
              </ul>
            ) : null}
            <AsOfLine asOf={chosen.preview.asOf} />
          </>
        )}
        {step === 'declined' && chosen ? (
          <p className="lt-callout lt-callout-bad" role="alert" data-testid="venue-route-declined">
            {t('Declined words', { venue: chosen.displayName })}
          </p>
        ) : null}
        {chosen ? priceNotice : null}
        {expiryNotice && chosen ? <p role="alert">{expiryNotice}</p> : null}
        {chosen ? holds.ticks : null}
        {chosen ? hold.ticks : null}
        <UnsentNote why={result === null ? start.unsent : null} confirm={confirmLabel} />
        {chosen ? (
          <Button
            tone={step === 'approval' ? 'secondary' : 'primary'}
            disabled={blocked}
            {...start.send}
            onClick={() => {
              setStep('review');
              void confirm();
            }}
          >
            {confirmLabel}
          </Button>
        ) : null}{' '}
        {result?.kind === 'unknown' ? (
          <Button tone="secondary" disabled={busy} onClick={() => void sendAgain()}>
            {t('Send again')}
          </Button>
        ) : null}{' '}
        <Button tone="secondary" onClick={onClose}>
          {t('Close review')}
        </Button>
        <OutcomeLine result={result} owner={owner} {...(chosen ? { venueId: chosen.venueId } : {})} />
        {filled && chosen ? (
          <p data-testid="venue-route-filled" data-line="route-outcome">
            {t('Sent to venue', { venue: chosen.displayName, ref: filled.venueRef ?? filled.order?.venueOrderId ?? t('Not known') })}
          </p>
        ) : null}
        {lossRefused ? <DailyLossRefused view={dailyLoss} code={lossRefused} /> : null}
        {result?.kind === 'refused' && coolDownRefusal(result.code) ? <CooldownRefused view={coolDown} code={result.code ?? ''} /> : null}
        {result?.kind === 'refused' && tradeLimitRefusal(result.code) ? (
          <TradeLimitRefused view={tradeLimit} code={result.code ?? ''} />
        ) : null}
        {after}
      </section>
    </Sheet>
  );
}
