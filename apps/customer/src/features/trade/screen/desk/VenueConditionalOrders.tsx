import { useRef, useState, type ReactNode } from 'react';
import { displayAmount, parseAmount } from '../../../../shared/money';
import { useVenueRead } from '../../venue/shared-read';
import {
  SPOT_CONDITIONAL_KINDS,
  type SpotConditionalKind,
  type SpotConditionalRequest,
  type SpotConditionalView,
  type SpotFeeLeg,
  type SpotLegView,
  type VenueMarket,
} from '../../venue-api';
import { VENUE_POLL_MS, heldKeys, outcomeText, useVenueApi, useWhenConnected } from '../../venue/VenueKit';
import { venueCopy } from '../../venue/venue-copy';
import { SendReviewSheet } from './SendReviewSheet';
import { useSendReview, type SendReview } from '../../venue/use-send-review';
import { ReviewRows, type ReviewRow } from '../futures/ProtectReview';
import { samePrice } from '../futures/exit-figures';
import { refusalOf, useExitSigner, useSignPrepared, type Refusal } from '../futures/VenueProtect';
import { canonical } from '../futures/venue-protect-logic';
import { useBalance } from '../futures/desk-view';
import { Button, Field, Segmented } from '@intafaced/ui/lit';
import { DecimalInput } from '@intafaced/ui/lit/templates';
import { futuresVenueCopy } from '../futures/venue-copy';
import { priceStepOf } from '../perps/price-step';
import { SpotAvailable, SpotTicketFields } from './SpotTicketParts';
import { spotConditionalCopy } from './spot-conditional-copy';
import { ENTRY_KINDS, SPOT_FIELDS, legsOutOfOrder, optionalField, spotClientId, type SpotField } from './spot-conditional-logic';
import { stamp } from '../../../../shared/time';
import { usePreferences } from '../../../../shared/preferences';

type CT = ReturnType<typeof spotConditionalCopy.useCopy>['t'];

export const CONDITIONAL_SIZE_ID = 'spot-conditional-size';
const DECIMALS = 18;

interface DeskConditional {
  head: ReactNode;
  kind: SpotConditionalKind;
  side: 'buy' | 'sell';
  free: string | null;
}

export function VenueConditionalOrders({
  market,
  owner,
  venueName,
  desk,
}: {
  market: VenueMarket;
  owner: string | null;
  venueName: string;
  desk?: DeskConditional;
}) {
  const { t } = spotConditionalCopy.useCopy();
  if (!owner) return null;
  if (desk)
    return (
      <section aria-label={t('Title')} data-testid="spot-conditional">
        <ConditionalForm market={market} owner={owner} venueName={venueName} desk={desk} />
      </section>
    );
  return (
    <section className="lt-panel" aria-label={t('Title')} data-testid="spot-conditional">
      <h2 className="lt-panel-title">{t('Title')}</h2>
      <p className="lt-note">{t('Note')}</p>
      <ConditionalForm market={market} owner={owner} venueName={venueName} />
    </section>
  );
}

const fieldLabel = (t: CT, kind: SpotConditionalRequest['kind'], f: SpotField) =>
  (kind === 'oco' || kind === 'bracket') && (f === 'triggerPrice' || f === 'limitPrice') ? t(`field_${f}_oco`) : t(`field_${f}`);

function positive(value: string): boolean {
  try {
    return /^\d+(\.\d+)?$/.test(value.trim()) && parseAmount(value.trim()) > 0n;
  } catch {
    return false;
  }
}

function RefusalAlert({ refusal }: { refusal: Refusal | null }) {
  const { t } = spotConditionalCopy.useCopy();
  if (!refusal) return null;
  return (
    <div className="lt-callout lt-callout-bad" role="alert" data-testid="spot-conditional-refusal">
      <p>{refusal.message}</p>
      {refusal.code ? <p className="lt-note">{t('Code', { code: refusal.code })}</p> : null}
    </div>
  );
}

function ConditionalForm({
  market,
  owner,
  venueName,
  desk,
}: {
  market: VenueMarket;
  owner: string;
  venueName: string;
  desk?: DeskConditional;
}) {
  const { t } = spotConditionalCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const perp = futuresVenueCopy.useCopy().t;
  const venue = useVenueApi();
  const sign = useSignPrepared(owner);
  const connected = useWhenConnected(owner);
  const personSigner = useExitSigner(owner);
  const [ownKind, setKind] = useState<SpotConditionalKind>('stop_limit');
  const [ownSide, setSide] = useState<'buy' | 'sell'>('sell');
  const kind = desk?.kind ?? ownKind;
  const side = desk?.side ?? ownSide;
  const [tif, setTif] = useState<'GTC' | 'IOC'>('GTC');
  const [size, setSize] = useState('');
  const [fields, setFields] = useState<Partial<Record<SpotField, string>>>({});
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [outcome, setOutcome] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const counter = useRef(1);
  const [clientIds, setClientIds] = useState(() => ({ buy: spotClientId(Date.now(), 0), sell: spotClientId(Date.now(), 1) }));
  const clientId = clientIds[side];
  const list = useVenueRead((signal) => venue.spotOrders(owner, signal), `spot-orders:${owner}`, VENUE_POLL_MS);
  const mine = (list.data?.orders ?? []).filter((o) => o.symbol === market.symbol);
  const engine = (market.triggerSources ?? []).includes('last') && (kind === 'stop_limit' || kind === 'stop_market') ? 'venue' : 'engine';
  const shown = SPOT_FIELDS[kind];

  const newDraft = () => {
    const next = spotClientId(Date.now(), (counter.current += 1));
    setClientIds((now) => ({ ...now, [side]: next }));
  };
  const redraft = () => {
    setOutcome(null);
    setRefusal(null);
    newDraft();
  };
  const [draftSide, setDraftSide] = useState(side);
  if (desk && draftSide !== side) {
    setDraftSide(side);
    setOutcome(null);
    setRefusal(null);
  }

  function request(): SpotConditionalRequest | Refusal {
    if (!positive(size)) return { message: t('Size invalid'), code: null };
    const out: SpotConditionalRequest = { owner, symbol: market.symbol, kind, side, quantity: canonical(size), clientOrderId: clientId };
    for (const f of shown) {
      const value = (fields[f] ?? '').trim();
      if (value === '') {
        if (f === 'triggerPrice' || optionalField(kind, side, f) || (f === 'limitPrice' && kind !== 'stop_limit')) continue;
        return { message: t('Field invalid', { field: fieldLabel(t, kind, f) }), code: null };
      }
      if (!positive(value)) return { message: t('Field invalid', { field: fieldLabel(t, kind, f) }), code: null };
      out[f] = canonical(value);
    }
    if (kind === 'bracket' || kind === 'oto') out.entryTif = tif;
    const problem = legsOutOfOrder(kind, side, out);
    if (problem) {
      const words =
        problem.key === 'tp_above_sl' || problem.key === 'tp_below_sl'
          ? t(`order_${problem.key}`, { tp: problem.tp, sl: problem.sl })
          : problem.key === 'limit_past_trigger'
            ? t(`order_limit_past_trigger_${problem.exit}`)
            : t(`order_close_side_${problem.side}`);
      return { message: words, code: 'form.legs_out_of_order' };
    }
    return out;
  }

  function askPlace() {
    if (sending || review.stage !== 'idle') return;
    setRefusal(null);
    setOutcome(null);
    const asked = request();
    if ('message' in asked) return setRefusal(asked);
    const chosen = engine === 'venue' || ENTRY_KINDS.has(kind) ? personSigner() : null;
    if (chosen && 'refusal' in chosen) return setRefusal(chosen.refusal);
    void review.open({ request: asked, where: engine, signer: chosen?.signer ?? null });
  }

  const review = useSendReview<PlaceAsk, PlaceFacts>({
    scope: `spot-conditional:${owner}:${market.symbol}`,
    read: async (ask) => {
      const legs = await venue.reviewSpotOrder(ask.request);
      if (!legs.ok) {
        setRefusal({ message: legs.message, code: legs.code ?? null });
        return { ok: true, value: null };
      }
      return { ok: true, value: { ...ask, legs: legs.data.legs, readAt: new Date().toISOString() } };
    },
    check: async (was) => {
      const legs = await venue.reviewSpotOrder(was.request);
      if (!legs.ok) return { why: legs.message };
      return sameLegs(was.legs, legs.data.legs) ? 'same' : 'changed';
    },
    send: async ({ request, signer }) => {
      setSending(true);
      try {
        await place(signer ? { ...request, signer } : request);
      } catch {
        setRefusal({ message: t('Place unknown'), code: null });
      } finally {
        setSending(false);
        list.reload();
      }
    },
    noAnswer: t('Review unread'),
  });

  async function place(asked: SpotConditionalRequest) {
    const created = await connected(() => venue.createSpotOrder(asked));
    if (!created.ok)
      return setRefusal({ message: created.reason === 'uncertain' ? t('Place unknown') : created.message, code: created.code ?? null });
    const made = created.data;
    const toSign = made.restsOn === 'venue' ? made : made.entry && !made.entry.signed ? made.entry : null;
    if (toSign) {
      const answer = await sign(toSign, { intent: { kind: 'place_order', symbol: asked.symbol, reduceOnly: false } });
      const refused = refusalOf(answer, (r) => outcomeText(v, r));
      if (answer.kind === 'outcome') newDraft();
      if (refused) return setRefusal(refused);
      if (made.restsOn === 'venue' && made.prepared.venueClientOrderId)
        heldKeys(owner).set(made.prepared.venueClientOrderId, made.actionKey);
      return setOutcome(made.restsOn === 'venue' ? t('Placed venue') : t('Placed entry'));
    }
    newDraft();
    const earlier = made.restsOn === 'engine' && made.reused ? made.conditional : null;
    const kept = (['triggerPrice', 'limitPrice'] as const).flatMap((f) => {
      const held = earlier?.[f];
      return held && asked[f] && !samePrice(held, asked[f]) ? [held] : [];
    })[0];
    if (kept) return setRefusal({ message: t('Placed earlier', { price: `${displayAmount(kept)} ${market.quoteAsset}` }), code: null });
    setOutcome(made.restsOn !== 'venue' && made.reused ? t('Placed same') : t('Placed engine'));
  }

  const said = (
    <>
      <RefusalAlert refusal={refusal ?? (review.problem && !review.shown ? { message: review.problem, code: null } : null)} />
      {outcome ? (
        <p role="status" data-testid="spot-conditional-outcome">
          {outcome}
        </p>
      ) : null}
    </>
  );
  if (desk) {
    const waits = sending || review.stage !== 'idle';
    return (
      <form
        className="lt-panel"
        data-lit-part="ticket"
        data-testid="spot-conditional-form"
        data-client-order-id={clientId}
        data-side={side}
        data-market-held={waits || size !== '' || Object.values(fields).some(Boolean) ? 'true' : undefined}
        aria-label={t(`kind_${kind}`)}
        onSubmit={(event) => {
          event.preventDefault();
          askPlace();
        }}
      >
        {desk.head}
        <SpotTicketFields type={kind}>
          <DecimalInput
            id={CONDITIONAL_SIZE_ID}
            label={t('Size', { base: market.baseAsset })}
            value={size}
            onValueChange={setSize}
            precision={DECIMALS}
            tick={market.lotSize}
            steppers={false}
          />
          {shown.map((f) => (
            <DecimalInput
              key={f}
              label={fieldLabel(t, kind, f)}
              value={fields[f] ?? ''}
              onValueChange={(x) => setFields((now) => ({ ...now, [f]: x }))}
              precision={DECIMALS}
              tick={priceStepOf(market, fields[f] ?? '')}
              steppers={false}
            />
          ))}
          {ENTRY_KINDS.has(kind) ? (
            <div className="pdt-exit-unit">
              <span aria-hidden="true">{t('Entry tif')}</span>
              <Segmented
                label={t('Entry tif')}
                options={(['GTC', 'IOC'] as const).map((x) => ({ value: x, label: x, name: t(`tif_${x}`) }))}
                value={tif}
                onChange={setTif}
              />
            </div>
          ) : null}
          <WhereItRuns engine={engine} owner={owner} venueName={venueName} />
        </SpotTicketFields>
        <div className="xd-ticket-go" data-lit-part="go">
          <SpotAvailable asset={side === 'buy' ? market.quoteAsset : market.baseAsset} free={desk.free} />
          {said}
          <div className="pdt-keys">
            <Button
              type="button"
              tone="secondary"
              data-testid="perps-ticket-clear"
              onClick={() => {
                setSize('');
                setFields({});
                redraft();
              }}
            >
              {perp('Clear ticket')}
            </Button>
            <Button type="submit" tone="primary" data-lit-order-side={side} busy={sending || review.stage === 'reading'} disabled={waits}>
              {t('Review')}
            </Button>
          </div>
        </div>
        {review.shown ? <PlaceReview review={review} shown={review.shown} market={market} /> : null}
      </form>
    );
  }
  return (
    <div className="lt-stack" data-testid="spot-conditional-form" data-client-order-id={clientId}>
      <div role="group" aria-label={t('Kind')} className="lt-row">
        {SPOT_CONDITIONAL_KINDS.map((k) => (
          <Button
            key={k}
            size="sm"
            tone={kind === k ? 'secondary' : 'quiet'}
            aria-pressed={kind === k}
            onClick={() => {
              setKind(k);
              setFields({});
              redraft();
            }}
          >
            {t(`kind_${k}`)}
          </Button>
        ))}
      </div>
      <div role="group" aria-label={t('Side')} className="lt-row">
        {(['buy', 'sell'] as const).map((x) => (
          <Button
            key={x}
            size="sm"
            tone={side === x ? 'secondary' : 'quiet'}
            aria-pressed={side === x}
            onClick={() => {
              setSide(x);
              redraft();
            }}
          >
            {t(`side_${x}`)}
          </Button>
        ))}
      </div>
      <p data-testid="spot-conditional-where" data-where={engine}>
        {engine === 'engine' ? t('where_engine') : t('where_venue')}
      </p>
      {engine === 'engine' ? <p className="lt-note">{t('where_engine_note', { venue: venueName })}</p> : null}
      {engine === 'engine' ? <AgentPermission owner={owner} /> : null}
      <NumberField label={t('Size', { base: market.baseAsset })} value={size} onChange={setSize} />
      {shown.map((f) => (
        <NumberField
          key={`${kind}:${f}`}
          label={fieldLabel(t, kind, f)}
          value={fields[f] ?? ''}
          onChange={(x) => setFields({ ...fields, [f]: x })}
        />
      ))}
      {kind === 'bracket' || kind === 'oto' ? (
        <div role="group" aria-label={t('Entry tif')} className="lt-row">
          {(['GTC', 'IOC'] as const).map((x) => (
            <Button key={x} size="sm" tone={tif === x ? 'secondary' : 'quiet'} aria-pressed={tif === x} onClick={() => setTif(x)}>
              {t(`tif_${x}`)}
            </Button>
          ))}
        </div>
      ) : null}
      <div className="lt-row">
        <Button
          tone="primary"
          busy={sending || review.stage === 'reading'}
          disabled={sending || review.stage !== 'idle'}
          onClick={askPlace}
        >
          {t('Review')}
        </Button>
      </div>
      {review.shown ? <PlaceReview review={review} shown={review.shown} market={market} /> : null}
      {said}
      <PendingList
        owner={owner}
        orders={mine}
        market={market}
        loaded={list.data !== null}
        failure={list.failure?.message ?? null}
        onChanged={list.reload}
      />
    </div>
  );
}

function WhereItRuns({ engine, owner, venueName }: { engine: 'venue' | 'engine'; owner: string; venueName: string }) {
  const { t } = spotConditionalCopy.useCopy();
  const agent = useSpotAgent(owner);
  const [open, setOpen] = useState<boolean | null>(null);
  if (engine === 'venue')
    return (
      <p className="lt-note" data-testid="spot-conditional-where" data-where={engine}>
        {t('where_venue')}
      </p>
    );
  return (
    <details
      className="sm-leverage spot-where"
      open={open ?? (agent.data !== null && !agent.data.approved)}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary data-testid="spot-conditional-where" data-where={engine}>
        {t('where_engine')}
      </summary>
      <p className="lt-note">{t('Note')}</p>
      <p className="lt-note">{t('where_engine_note', { venue: venueName })}</p>
      <AgentPermission owner={owner} />
    </details>
  );
}

function useSpotAgent(owner: string) {
  const venue = useVenueApi();
  return useVenueRead((signal) => venue.spotAgent(owner, signal), `spot-agent:${owner}`, VENUE_POLL_MS);
}

interface PlaceAsk {
  readonly request: SpotConditionalRequest;
  readonly where: 'venue' | 'engine';
  readonly signer: SpotConditionalRequest['signer'] | null;
}

interface PlaceFacts extends PlaceAsk {
  readonly legs: readonly SpotFeeLeg[];
  readonly readAt: string;
}

const LEG_TERMS = ['role', 'side', 'price', 'quantity', 'venueFeeBps', 'builderFeeBps', 'estimatedFee'] as const;
export const sameLegs = (was: readonly SpotFeeLeg[], now: readonly SpotFeeLeg[]) =>
  was.length === now.length && was.every((leg, i) => LEG_TERMS.every((term) => leg[term] === now[i]![term]));

const sizeLine = (t: CT, order: { side: 'buy' | 'sell'; quantity: string }, market: VenueMarket | null) =>
  `${t(`side_${order.side}`)} ${displayAmount(order.quantity)}${market ? ` ${market.baseAsset}` : ''}`;

const PRICE_FIELDS = ['entryPrice', 'takeProfitPrice', 'triggerPrice', 'limitPrice', 'closePrice'] as const;

function PlaceReview({ review, shown, market }: { review: SendReview<PlaceAsk, PlaceFacts>; shown: PlaceFacts; market: VenueMarket }) {
  const { t } = spotConditionalCopy.useCopy();
  const { request, where, legs } = shown;
  const rows: ReviewRow[] = [
    ['kind', t('col_kind'), t(`kind_${request.kind}`), request.kind],
    ['order', t('col_side'), sizeLine(t, request, market), request.quantity],
    ...PRICE_FIELDS.flatMap((field): ReviewRow[] => {
      const price = request[field];
      return price ? [[field, fieldLabel(t, request.kind, field), `${displayAmount(price)} ${market.quoteAsset}`, price]] : [];
    }),
    ...(request.entryTif ? [['tif', t('Entry tif'), t(`tif_${request.entryTif}`), request.entryTif] as const] : []),
    ['where', t('col_where'), where === 'venue' ? t('where_venue') : t('where_engine'), where],
  ];
  return (
    <SendReviewSheet
      review={review}
      testId="spot-conditional-place"
      title={t('Place title', { kind: t(`kind_${request.kind}`), symbol: market.symbol })}
      confirmLabel={t('Place')}
      asOf={shown.readAt}
      signedBy={shown.signer ? 'trading session' : 'wallet or engine'}
    >
      <ReviewRows rows={rows} />
      <LegFees legs={legs} />
    </SendReviewSheet>
  );
}

interface ChangeFacts {
  readonly change: 'cancel' | { readonly triggerPrice: string; readonly limitPrice?: string };
  readonly order: SpotConditionalView;
}

const sameOrder = (was: SpotConditionalView, now: SpotConditionalView) =>
  was.status === now.status &&
  samePrice(was.quantity, now.quantity) &&
  was.triggerPrice === now.triggerPrice &&
  was.limitPrice === now.limitPrice &&
  was.legs.length === now.legs.length &&
  was.legs.every((leg, i) => leg.status === now.legs[i]!.status && leg.filled === now.legs[i]!.filled);

function ChangeReview({
  review,
  shown,
  market,
}: {
  review: SendReview<ChangeFacts['change'], ChangeFacts>;
  shown: ChangeFacts;
  market: VenueMarket;
}) {
  const { t } = spotConditionalCopy.useCopy();
  const { change, order } = shown;
  const price = (value: string) => `${displayAmount(value)} ${market.quoteAsset}`;
  const kind = t(`kind_${order.kind}`);
  const names = { kind: order.kind === 'oco' ? kind : kind.toLowerCase(), symbol: order.symbol };
  const now: ReviewRow[] = [
    ['kind', t('col_kind'), kind, order.kind],
    ['order', t('col_side'), sizeLine(t, order, market), order.quantity],
    ...(order.triggerPrice ? [['from', t('Trigger now'), price(order.triggerPrice), order.triggerPrice] as const] : []),
    ...(order.limitPrice ? [['from-limit', t('Limit now'), price(order.limitPrice), order.limitPrice] as const] : []),
    ...(order.referencePrice ? [['reference', t('col_reference'), price(order.referencePrice), order.referencePrice] as const] : []),
  ];
  const next: ReviewRow[] =
    change === 'cancel'
      ? []
      : [
          ['to', t('Modify trigger'), price(change.triggerPrice), change.triggerPrice],
          ...(change.limitPrice ? [['to-limit', t('Modify limit'), price(change.limitPrice), change.limitPrice] as const] : []),
        ];
  return (
    <SendReviewSheet
      review={review}
      testId={change === 'cancel' ? 'spot-conditional-cancel' : 'spot-conditional-modify'}
      title={t(change === 'cancel' ? 'Cancel title' : 'Modify title', names)}
      confirmLabel={t(change === 'cancel' ? 'Cancel confirm' : 'Modify confirm')}
      asOf={null}
      signedBy="wallet or engine"
    >
      <ReviewRows rows={[...now, ...next]} />
    </SendReviewSheet>
  );
}

export function LegFees({ legs }: { legs: readonly SpotFeeLeg[] }) {
  const { t } = spotConditionalCopy.useCopy();
  return (
    <section aria-label={t('Review title')} data-testid="spot-conditional-review" className="lt-stack">
      <h3 className="lt-label">{t('Review title')}</h3>
      <ul>
        {legs.map((leg) => {
          const base = {
            role: t(`role_${leg.role}`),
            side: t(`side_${leg.side}`),
            quantity: canonical(leg.quantity),
            price: canonical(leg.price),
            liquidity: t(`liquidity_${leg.liquidity}`),
          };
          return (
            <li key={leg.role} data-leg={leg.role} data-liquidity={leg.liquidity}>
              {leg.venueFeeBps === null || leg.estimatedFee === null
                ? t('review_row_unpublished', base)
                : t('review_row', {
                    ...base,
                    bps: canonical(leg.venueFeeBps),
                    builder: canonical(leg.builderFeeBps ?? '0'),
                    fee: canonical(leg.estimatedFee),
                    asset: leg.feeAsset,
                  })}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function NumberField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return <Field label={label} aria-label={label} inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} />;
}

interface SpotRevokeFacts {
  readonly ends: readonly SpotConditionalView[];
  /** How much else signs with this permission: it ends too. */
  readonly others: number;
  /** Stops and targets of futures orders that haven't filled: nobody sets them without it. */
  readonly waiting: number;
}

export function AgentPermission({ owner }: { owner: string }) {
  const { t } = spotConditionalCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const venue = useVenueApi();
  const sign = useSignPrepared(owner);
  const connected = useWhenConnected(owner);
  const agent = useSpotAgent(owner);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [revokedNote, setRevokedNote] = useState(false);
  const busy = useRef(false);

  async function approve() {
    if (busy.current) return;
    busy.current = true;
    setRefusal(null);
    setRevokedNote(false);
    try {
      const prepared = await connected(() => venue.prepareSpotAgent(owner));
      if (!prepared.ok) return setRefusal({ message: prepared.message, code: prepared.code ?? null });
      const answer = await sign(prepared.data, { intent: null });
      const refused = refusalOf(answer, (r) => outcomeText(v, r));
      if (refused) return setRefusal(refused);
      setAccepted(true);
    } finally {
      busy.current = false;
      agent.reload();
    }
  }

  const readEnds = async (): Promise<SpotRevokeFacts | null> => {
    const [list, permission] = await Promise.all([venue.spotOrders(owner), venue.spotAgent(owner)]);
    if (!list.ok || !permission.ok) return null;
    const { otherUses: others = 0, waitingExits: waiting = 0 } = permission.data;
    return { ends: list.data.orders.filter((o) => LIVE.has(o.status)), others, waiting };
  };
  const revokeReview = useSendReview<true, SpotRevokeFacts>({
    scope: `spot-revoke:${owner}`,
    read: async () => {
      const now = await readEnds();
      return now ? { ok: true, value: now } : { ok: false, why: t('Orders unread') };
    },
    check: async (was) => {
      const now = await readEnds();
      if (!now) return { why: t('Orders unread') };
      const said = ({ ends, others, waiting }: SpotRevokeFacts) => JSON.stringify([ends.map((o) => o.id), others, waiting]);
      return said(now) === said(was) ? 'same' : 'changed';
    },
    send: () => revoke().catch(() => setRefusal({ message: t('Change unknown'), code: null })),
    noAnswer: t('Orders unread'),
  });

  async function revoke() {
    if (busy.current) return;
    busy.current = true;
    setRefusal(null);
    try {
      const res = await venue.revokeSpotAgent(owner);
      if (!res.ok) return setRefusal({ message: res.reason === 'uncertain' ? t('Change unknown') : res.message, code: res.code ?? null });
      setAccepted(false);
      if (res.data.revoke) {
        const answer = await sign(res.data.revoke, { intent: null });
        const refused = refusalOf(answer, (r) => outcomeText(v, r));
        if (refused) return setRefusal(refused);
      }
      setRevokedNote(true);
    } finally {
      busy.current = false;
      agent.reload();
    }
  }

  const approved = agent.data?.approved === true || accepted;
  const needsRenewal = agent.data?.needsRenewal === true;
  const revokePending = agent.data?.revokePending === true;
  return (
    <section className="lt-stack" aria-label={t('Agent permission')} data-testid="spot-agent">
      <h3 className="lt-label">{t('Agent permission')}</h3>
      <p>{t('Agent note')}</p>
      {approved ? (
        <>
          <p role="status">{t('Agent approved')}</p>
          {agent.data?.validUntil ? <p className="lt-note">{t('Agent expires', { at: agent.data.validUntil })}</p> : null}
          <div className="lt-actions">
            {needsRenewal ? (
              <Button tone="primary" onClick={() => void approve()}>
                {t('Agent renew')}
              </Button>
            ) : null}
            <Button tone="secondary" onClick={() => void revokeReview.open(true)}>
              {t('Agent revoke')}
            </Button>
          </div>
        </>
      ) : agent.failure ? (
        <RefusalAlert refusal={{ message: agent.failure.message, code: agent.failure.code ?? null }} />
      ) : agent.data ? (
        <div className="lt-actions">
          <Button tone="primary" onClick={() => void approve()}>
            {t('Agent approve')}
          </Button>
          {revokePending ? (
            <Button tone="secondary" onClick={() => void revokeReview.open(true)}>
              {t('Agent revoke')}
            </Button>
          ) : null}
        </div>
      ) : (
        <p className="lt-note">{t('Agent checking')}</p>
      )}
      {revokedNote && !approved ? <p role="status">{t('Agent revoked')}</p> : null}
      <RefusalAlert
        refusal={refusal ?? (revokeReview.problem && !revokeReview.shown ? { message: revokeReview.problem, code: null } : null)}
      />
      {revokeReview.shown ? (
        <SendReviewSheet
          review={revokeReview}
          testId="spot-revoke-review"
          title={t('Revoke title')}
          confirmLabel={t('Revoke confirm')}
          asOf={null}
          signedBy="wallet or engine"
        >
          <p>{revokeReview.shown.ends.length === 0 ? t('Revoke none') : t('Revoke orders', { count: revokeReview.shown.ends.length })}</p>
          {revokeReview.shown.others > 0 ? <p>{t('Revoke others', { count: revokeReview.shown.others })}</p> : null}
          {revokeReview.shown.waiting > 0 ? <p>{t('Revoke waiting', { count: revokeReview.shown.waiting })}</p> : null}
          <ReviewRows
            rows={revokeReview.shown.ends.map((o) => [o.id, `${t(`kind_${o.kind}`)} ${o.symbol}`, sizeLine(t, o, null), o.quantity])}
          />
        </SendReviewSheet>
      ) : null}
    </section>
  );
}

export function SpotPendingOrders({
  owner,
  market,
  markets,
  only,
}: {
  owner: string;
  market: VenueMarket;
  markets: readonly VenueMarket[];
  only: string | null;
}) {
  const venue = useVenueApi();
  const list = useVenueRead((signal) => venue.spotOrders(owner, signal), `spot-orders:${owner}`, VENUE_POLL_MS);
  const orders = (list.data?.orders ?? []).filter((o) => only === null || o.symbol === only);
  if (orders.length === 0 && !list.failure) return null;
  const marketOf = (symbol: string): VenueMarket => {
    const [baseAsset = symbol, quoteAsset = market.quoteAsset] = symbol.split('-');
    return markets.find((m) => m.symbol === symbol) ?? { ...market, symbol, baseAsset, quoteAsset };
  };
  return (
    <PendingList
      owner={owner}
      orders={orders}
      market={market}
      loaded={list.data !== null}
      failure={list.failure?.message ?? null}
      onChanged={list.reload}
      rows={marketOf}
    />
  );
}

function PendingList({
  owner,
  orders,
  market,
  loaded,
  failure,
  onChanged,
  rows,
}: {
  owner: string;
  orders: SpotConditionalView[];
  market: VenueMarket;
  loaded: boolean;
  failure: string | null;
  onChanged: () => void;
  rows?: (symbol: string) => VenueMarket;
}) {
  const { t } = spotConditionalCopy.useCopy();
  return (
    <section aria-label={t('Pending title')} data-testid="spot-conditional-pending" className="lt-stack">
      <h3 className="lt-label">{t('Pending title')}</h3>
      {failure ? (
        <p className="lt-note lt-note-bad">{failure}</p>
      ) : orders.length === 0 ? (
        loaded ? (
          <p className="lt-note">{t('Pending empty')}</p>
        ) : null
      ) : (
        <table className="lt-table" data-stack={rows ? undefined : 'always'}>
          <thead>
            <tr>
              {(['kind', 'side', 'size', 'trigger', 'reference', 'status', 'where', 'legs', 'actions'] as const).map((c) => (
                <th key={c} scope="col">
                  {t(`col_${c}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {orders.map((o) => (
              <PendingRow
                key={o.id}
                owner={owner}
                order={o}
                market={rows?.(o.symbol) ?? market}
                named={rows !== undefined}
                onChanged={onChanged}
              />
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

const LIVE = new Set(['entry', 'placing', 'open', 'armed']);
const REASONS = ['entry_filled_nothing', 'take_profit_ended', 'cancelled', 'ended_on_venue'] as const;
const isReason = (r: string | null): r is (typeof REASONS)[number] => REASONS.includes(r as (typeof REASONS)[number]);

function legLine(t: CT, leg: SpotLegView, asset: (leg: SpotLegView) => string, shown: (text: string) => string): string {
  return t('leg_line', {
    role: t(`role_${leg.role}`),
    side: t(`side_${leg.side}`),
    quantity: shown(canonical(leg.quantity)),
    price: leg.type === 'market' ? t('leg_market') : leg.price ? t('leg_price', { price: shown(canonical(leg.price)) }) : '',
    trigger: leg.triggerPrice ? t('leg_trigger', { price: shown(canonical(leg.triggerPrice)) }) : '',
    where: leg.restsOn === 'venue' ? t('leg_venue') : t('leg_engine'),
    status: t(`leg_${leg.status}`),
    locked: leg.locked && parseAmount(leg.locked) > 0n ? t('leg_locked', { locked: shown(canonical(leg.locked)), asset: asset(leg) }) : '',
    linked: leg.linkedTo ? t('leg_linked', { role: t(`role_${leg.linkedTo}`).toLowerCase() }) : '',
  });
}

function PendingRow({
  owner,
  order: o,
  market,
  named,
  onChanged,
}: {
  owner: string;
  order: SpotConditionalView;
  market: VenueMarket;
  named: boolean;
  onChanged: () => void;
}) {
  const { timeZone } = usePreferences();
  const { t } = spotConditionalCopy.useCopy();
  const balance = useBalance();
  const venue = useVenueApi();
  const [editing, setEditing] = useState(false);
  const [trigger, setTrigger] = useState(o.triggerPrice ?? '');
  const [limit, setLimit] = useState(o.limitPrice ?? '');
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const resting = o.kind === 'stop_limit' && o.status === 'fired' && ['open', 'partially_filled'].includes(o.legs[0]?.status ?? '');
  const live = LIVE.has(o.status);
  const modifiable = live && o.kind !== 'oto' && o.triggerPrice !== null;

  const orderNow = async (): Promise<{ order: SpotConditionalView } | { why: string }> => {
    const list = await venue.spotOrders(owner);
    if (!list.ok) return { why: t('Orders unread') };
    const order = list.data.orders.find((one) => one.id === o.id);
    return order && (LIVE.has(order.status) || order.status === 'fired') ? { order } : { why: t('Order gone') };
  };
  const review = useSendReview<ChangeFacts['change'], ChangeFacts>({
    scope: `spot-change:${o.id}`,
    read: async (change) => {
      const now = await orderNow();
      return 'why' in now ? { ok: false, why: now.why } : { ok: true, value: { change, order: now.order } };
    },
    check: async (was) => {
      const now = await orderNow();
      return 'why' in now ? now : sameOrder(was.order, now.order) ? 'same' : 'changed';
    },
    send: async ({ change }) => {
      const answer = await (change === 'cancel' ? venue.cancelSpotOrder(o.id) : venue.modifySpotOrder(o.id, change)).catch(() => null);
      if (answer?.ok) setEditing(false);
      else
        setRefusal(
          answer === null || answer.reason === 'uncertain'
            ? { message: t('Change unknown'), code: null }
            : { message: answer.message, code: answer.code ?? null },
        );
      onChanged();
    },
    noAnswer: t('Orders unread'),
  });
  const takesLimit = o.kind === 'stop_limit' || o.limitPrice !== null;

  function askSave() {
    setRefusal(null);
    if (!positive(trigger)) return setRefusal({ message: t('Field invalid', { field: t('Modify trigger') }), code: null });
    if (takesLimit && !positive(limit)) return setRefusal({ message: t('Field invalid', { field: t('Modify limit') }), code: null });
    void review.open({ triggerPrice: canonical(trigger), ...(takesLimit ? { limitPrice: canonical(limit) } : {}) });
  }

  function askCancel() {
    setRefusal(null);
    void review.open('cancel');
  }

  const asset = (leg: SpotLegView) => leg.lockedAsset ?? '';
  return (
    <tr data-client-order-id={o.clientOrderId} data-kind={o.kind} data-status={o.status} data-id={o.id}>
      <td data-cell="kind" data-label={t('col_kind')}>
        {t(`kind_${o.kind}`)}
        {named ? <span className="lt-quiet"> {o.symbol}</span> : null}
      </td>
      <td data-cell="side" data-label={t('col_side')}>
        {t(`side_${o.side}`)}
      </td>
      <td data-cell="size" data-label={t('col_size')}>
        {balance(canonical(o.quantity))}
      </td>
      <td data-cell="trigger" data-label={t('col_trigger')}>
        {o.triggerPrice ? balance(canonical(o.triggerPrice)) : ''}
      </td>
      <td data-cell="reference" data-label={t('col_reference')}>
        {o.referencePrice ? `${canonical(o.referencePrice)} (${t('Reference note')})` : live ? t('reference_none') : ''}
      </td>
      <td data-cell="status" data-label={t('col_status')}>
        <span>
          {t(`status_${o.status}`)}
          {o.status === 'fired' && o.legs[0] ? <span> · {t(`leg_${o.legs[0].status}`)}</span> : null}
          {o.failure ? <span className="lt-note-bad"> · {t('Failure', { failure: o.failure })}</span> : null}
          {o.status === 'cancelled' && isReason(o.cancelReason) ? <span> · {t(`Cancel reason ${o.cancelReason}`)}</span> : null}
          {o.expireAt ? (
            <span data-expire-at={o.expireAt}>
              {' · '}
              {t(o.status === 'expired' ? 'Expired at' : 'Expires at', { at: stamp(o.expireAt, timeZone) })}
            </span>
          ) : null}
        </span>
      </td>
      <td data-cell="where" data-label={t('col_where')}>
        {o.label}
      </td>
      <td data-cell="legs" data-label={t('col_legs')}>
        <ul>
          {o.legs.map((leg) => (
            <li key={leg.role} data-leg={leg.role} data-leg-status={leg.status} data-rests-on={leg.restsOn}>
              {legLine(t, leg, asset, balance)}
            </li>
          ))}
        </ul>
      </td>
      <td data-cell="actions" data-label={t('col_actions')}>
        <span className="lt-actions">
          {modifiable && !editing ? (
            <Button size="sm" tone="secondary" aria-label={`${t('Modify')} ${o.clientOrderId}`} onClick={() => setEditing(true)}>
              {t('Modify')}
            </Button>
          ) : null}
          {editing ? (
            <span className="lt-stack-tight lt-tight">
              <NumberField label={t('Modify trigger')} value={trigger} onChange={setTrigger} />
              {takesLimit ? <NumberField label={t('Modify limit')} value={limit} onChange={setLimit} /> : null}
              <Button tone="primary" size="sm" disabled={review.stage !== 'idle'} onClick={askSave}>
                {t('Save')}
              </Button>
            </span>
          ) : null}
          {live || resting ? (
            <Button
              size="sm"
              tone="secondary"
              aria-label={`${t('Cancel')} ${o.clientOrderId}`}
              disabled={review.stage !== 'idle'}
              onClick={askCancel}
            >
              {t('Cancel')}
            </Button>
          ) : null}
          <RefusalAlert refusal={refusal ?? (review.problem && !review.shown ? { message: review.problem, code: null } : null)} />
        </span>
        {review.shown ? <ChangeReview review={review} shown={review.shown} market={market} /> : null}
      </td>
    </tr>
  );
}
