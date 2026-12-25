import { useMemo, useRef, useState } from 'react';
import { Button } from '@intafaced/ui/lit';
import type { ProtocolEmbeddedWalletRecord } from '@intafaced/contracts/protocol-embedded-wallet';
import { tradingMarketsSchema } from '@intafaced/contracts/protocol-trading-session';
import { SESSION_KEY_NAME } from '@intafaced/contracts/trade-venue-door';
import { wentNowhere, type ApiClient, type ApiResult } from '../../../shared/api';
import { useWhenSet } from '../../../shared/outside';
import { useResource } from '../../../shared/resource';
import type { embeddedWalletCopy } from './embedded-wallet-copy';
import type { ClientFailure, EmbeddedWalletClient } from './provider-client';
import { matchesOwnerActionTypedData, scaleDecimal, type ExpectedOwnerAction } from './owner-action';
import {
  createTradingSessionApi,
  dropKey,
  dropUncertainOrder,
  freshKey,
  bindLiveKey,
  heldKey,
  joinLiveSession,
  keepKey,
  keepUncertainOrder,
  keyFor,
  orderKey,
  readUncertainOrder,
  signWithSessionKey,
  type HeldKey,
  type OrderByKey,
  type Prepared,
  type SessionStatus,
  type SessionView,
  type SubmitAnswer,
  type UncertainOrder,
} from './trading-session';
import { usePreferences } from '../../../shared/preferences';
import { stamp } from '../../../shared/time';
import { RefusalReference } from '../../../shared/refusal-reference';

type T = ReturnType<typeof embeddedWalletCopy.useCopy>['t'];
type Failed = Extract<ApiResult<unknown>, { ok: false }>;

function decimalAtLeast(a: string, b: string): boolean {
  const x = scaleDecimal(a.trim());
  const y = scaleDecimal(b.trim());
  return x !== null && y !== null && x >= y;
}

type Said = { tone: 'status' | 'alert'; text: string; code?: string };

export function TradingSession(props: {
  api: ApiClient;
  userId: string;
  wallet: ProtocolEmbeddedWalletRecord;
  client: EmbeddedWalletClient | null;
  providerFailure: (failure: ClientFailure, nothingSent?: boolean) => string;
  t: T;
  lead?: boolean;
}) {
  const { timeZone } = usePreferences();
  const { api, userId, wallet, client, providerFailure, t, lead } = props;
  const tone = (main: boolean) => (lead === undefined || (lead && main) ? 'primary' : 'secondary');
  const owner = wallet.address.toLowerCase();
  const venue = useMemo(() => createTradingSessionApi(api), [api]);
  const [epoch, setEpoch] = useState(0);
  const door = useResource((signal) => venue.door(signal), `venue-door:${userId}`);
  const doorReady =
    door.resource.status === 'ready' && door.resource.data.enabled && door.resource.data.available ? door.resource.data : null;
  const [held, setHeld] = useState<HeldKey | null>(() => heldKey(userId));
  const session = useResource(
    async (signal): Promise<ApiResult<SessionStatus | null>> => {
      if (!doorReady) return { ok: true, data: null };
      const answer = await venue.session(owner, signal);
      if (answer.ok) {
        const kept = heldKey(userId);
        const next = bindLiveKey(userId, answer.data.current, kept) ?? (await joinLiveSession(userId, answer.data.current, kept));
        if (next && !signal.aborted) setHeld(next);
        else if (kept && !signal.aborted && keyFor(answer.data.current, kept) === 'use')
          setHeld((now) => (now?.address === kept.address ? now : kept));
      }
      return answer;
    },
    `venue-session:${userId}:${owner}:${doorReady ? 'on' : 'off'}:${epoch}`,
  );
  const approval = useResource(
    (signal) => (doorReady?.builder ? venue.builderFeeApproval(owner, signal) : Promise.resolve({ ok: true as const, data: null })),
    `venue-builder-approval:${userId}:${owner}:${doorReady?.builder ? 'on' : 'off'}:${epoch}`,
  );
  const markets = useResource(
    (signal) =>
      doorReady ? api.rest('/venue/markets', tradingMarketsSchema, { signal }) : Promise.resolve({ ok: true as const, data: null }),
    `venue-markets:${userId}:${doorReady ? 'on' : 'off'}`,
  );
  const [said, setSaid] = useState<Said | null>(null);
  const [placed, setPlaced] = useState<{ key: string; status: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const starting = useRef<string | null>(null);
  const [order, setOrder] = useState({ symbol: '', side: 'buy', amount: '0.001', price: '1000' });
  const [uncertainOf, setUncertainOf] = useState<{ userId: string; order: UncertainOrder | null }>(() => ({
    userId,
    order: readUncertainOrder(userId),
  }));
  if (uncertainOf.userId !== userId) setUncertainOf({ userId, order: readUncertainOrder(userId) });
  const uncertain = uncertainOf.userId === userId ? uncertainOf.order : readUncertainOrder(userId);
  const setUncertain = (next: UncertainOrder | null) => setUncertainOf({ userId, order: next });
  const orphaned = uncertain && uncertain.owner === owner && held?.pendingOrder?.key !== uncertain.key ? uncertain : null;
  const [orderCheckEpoch, setOrderCheckEpoch] = useState(0);
  const orphanedRead = useResource(
    async (signal): Promise<ApiResult<OrderByKey | null>> => {
      if (!doorReady || !orphaned) return { ok: true, data: null };
      const answer = await venue.orderByKey(orphaned.key, signal);
      if (signal.aborted) return answer;
      if (answer.ok) {
        const state = answer.data.state;
        if (state === 'accepted') {
          const status = answer.data.order?.status ?? 'accepted';
          dropUncertainOrder(userId);
          setUncertain(null);
          setPlaced((list) => (list.some((p) => p.key === orphaned.key) ? list : [...list, { key: orphaned.key, status }]));
          setSaid({ tone: 'status', text: t('orderPlaced', { venue: doorReady.venue.displayName, status }) });
        } else if (state === 'refused') {
          dropUncertainOrder(userId);
          setUncertain(null);
          const refusal = answer.data.refusal;
          if (refusal?.code === 'signer_not_authorised') {
            setSaid({ tone: 'alert', text: t('orderKeyEnded'), code: `trade.venue.${refusal.code}` });
            setEpoch((n) => n + 1);
          } else {
            setSaid({
              tone: 'alert',
              text: t('orderRefused', { detail: refusal?.detail ?? '' }),
              ...(refusal?.code ? { code: `trade.venue.${refusal.code}` } : {}),
            });
          }
        } else if (state === 'not_sent') {
          dropUncertainOrder(userId);
          setUncertain(null);
          setSaid({ tone: 'status', text: t('orderNotSent') });
        }
      } else if (answer.code === 'trade.venue_action_unknown') {
        dropUncertainOrder(userId);
        setUncertain(null);
        setSaid({ tone: 'status', text: t('orderNotSent') });
      }
      return answer;
    },
    `venue-pending-order:${userId}:${owner}:${doorReady ? 'on' : 'off'}:${orphaned?.key ?? ''}:${orderCheckEpoch}`,
  );

  const read = session.resource.status === 'ready' ? session.resource.data : null;
  const sessionRead = session.resource.status === 'ready';
  const current: SessionView | null = read?.current ?? null;
  const use = read ? keyFor(current, held) : 'none';
  useWhenSet(JSON.stringify([use, userId, held?.address ?? null, current]), () => {
    if (starting.current && current?.agentAddress.toLowerCase() === starting.current) starting.current = null;
    if (use !== 'drop' || (held && held.address === starting.current)) return;
    dropKey(userId);
    setHeld(null);
  });

  const venueName = doorReady?.venue.displayName ?? '';
  const spot =
    markets.resource.status === 'ready' ? (markets.resource.data?.value ?? []).filter((m) => m.orderTypes.includes('limit')) : [];
  const symbol = order.symbol || spot[0]?.symbol || '';
  const approvedBps = approval.resource.status === 'ready' && approval.resource.data ? approval.resource.data.value : null;
  const builderApproved = doorReady?.builder && approvedBps !== null ? decimalAtLeast(approvedBps, doorReady.builder.feeBps) : false;

  async function once(work: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setSaid(null);
    try {
      await work();
    } catch {
      setSaid({ tone: 'alert', text: t('otherBody') });
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  const refused = (failure: Failed, fallback = t('otherBody')) =>
    setSaid({
      tone: 'alert',
      text: failure.message && failure.code?.startsWith('trade.venue') ? failure.message : fallback,
      code: failure.code,
    });
  const reread = () => setEpoch((n) => n + 1);

  async function ownerSigns(
    prepared: Prepared,
    expected: ExpectedOwnerAction | null,
  ): Promise<{ status: 'sent'; data: SubmitAnswer } | { status: 'mismatch' | 'failed' }> {
    if (!doorReady) return { status: 'failed' };
    let signature = { digest: prepared.prepared.digest, signature: '0x', signedBy: owner };
    if (!prepared.signed) {
      if (!client) return { status: 'failed' };
      if (
        !expected ||
        !matchesOwnerActionTypedData(prepared.prepared.typedData, expected, {
          owner,
          venueId: doorReady.venue.id,
          test: doorReady.test,
        })
      ) {
        setSaid({ tone: 'alert', text: t('otherBody') });
        return { status: 'mismatch' };
      }
      const signed = await client.signTypedData(wallet.providerWalletId, prepared.prepared.typedData);
      if (!signed.ok) {
        setSaid({ tone: 'alert', text: providerFailure(signed.failure, signed.nothingSent) });
        return { status: 'failed' };
      }
      signature = { digest: prepared.prepared.digest, signature: signed.data.signature, signedBy: signed.data.address.toLowerCase() };
    }
    const sent = await venue.submit(prepared.actionKey, signature);
    if (!sent.ok) {
      refused(sent);
      return { status: 'failed' };
    }
    return { status: 'sent', data: sent.data };
  }

  const approveBuilder = () =>
    once(async () => {
      if (!doorReady?.builder) return;
      const prepared = await venue.prepare({
        owner,
        signer: { role: 'owner', address: owner },
        intent: { kind: 'approve_builder_fee', builder: doorReady.builder.address, maxFeeBps: doorReady.builder.feeBps },
        actionKey: `builder-fee:${userId}:${doorReady.venue.id}:${doorReady.builder.feeBps}`,
      });
      if (!prepared.ok) return refused(prepared);
      const result = await ownerSigns(prepared.data, {
        kind: 'approve_builder_fee',
        builder: doorReady.builder.address,
        maxFeeBps: doorReady.builder.feeBps,
      });
      if (result.status === 'sent' && result.data.outcome.definite && !result.data.outcome.accepted) {
        setSaid({ tone: 'alert', text: result.data.outcome.refusal.detail });
      }
      reread();
    });

  const start = () =>
    once(async () => {
      if (!sessionRead) return;
      const joined = await joinLiveSession(userId, current, held);
      if (joined) {
        setHeld(joined);
        return reread();
      }
      const readBack = use !== 'pending' && current?.state === 'approving';
      const createdFresh = !(use === 'pending' && held) && !readBack;
      const key = use === 'pending' && held ? held : readBack ? null : await freshKey(userId);
      if (key) {
        starting.current = key.address;
        setHeld(key);
      }
      const started = await venue.start(owner, key?.address ?? current!.agentAddress);
      if (!started.ok) {
        starting.current = null;
        if (started.code === 'trade.venue_session_key_reused') {
          dropKey(userId);
          setHeld(null);
        }
        return refused(started);
      }
      const result = await ownerSigns(started.data, key ? { kind: 'approve_agent', agentAddress: key.address } : null);
      if (result.status !== 'sent') starting.current = null;
      if (result.status === 'mismatch' && createdFresh) {
        dropKey(userId);
        setHeld(null);
      }
      reread();
    });

  const end = () =>
    once(async () => {
      if (!current || !held || use !== 'use') return;
      const ending = await venue.end(owner);
      if (!ending.ok) return refused(ending);
      const result = await ownerSigns(ending.data, {
        kind: 'revoke_agent',
        agentAddress: held.address,
        agentName: current.agentName ?? SESSION_KEY_NAME,
      });
      if (result.status === 'sent' && result.data.outcome.definite && result.data.outcome.accepted) {
        dropKey(userId);
        setHeld(null);
      }
      reread();
    });

  const place = () =>
    once(async () => {
      if (!current || !held || use !== 'use' || orphaned) return;
      let key = held;
      const hadPending = key.pendingOrder !== null;
      const pending = key.pendingOrder ?? {
        key: orderKey(userId, current.sessionId, key.nextTicket, key.lane),
        intent: {
          kind: 'place_order',
          symbol,
          side: order.side,
          type: 'limit',
          amount: order.amount.trim(),
          price: order.price.trim(),
          timeInForce: 'GTC',
          reduceOnly: false,
          clientOrderKey: orderKey(userId, current.sessionId, key.nextTicket, key.lane),
          builderFee: null,
        },
      };
      const keep = (next: HeldKey) => {
        key = keepKey(userId, next);
        setHeld(key);
      };
      const clearUncertain = () => {
        dropUncertainOrder(userId);
        setUncertain(null);
      };
      const settled = () => {
        clearUncertain();
        keep({ ...key, pendingOrder: null, nextTicket: key.nextTicket + 1 });
      };
      setUncertain(keepUncertainOrder(userId, { key: pending.key, owner }));
      keep({ ...key, pendingOrder: pending });
      const prepared = await venue.prepare({ owner, signer: { role: 'agent', address: key.address }, intent: pending.intent });
      if (!prepared.ok) {
        if (!hadPending && prepared.reason !== 'uncertain') {
          clearUncertain();
          keep({ ...key, pendingOrder: null });
        }
        if (prepared.code === 'trade.venue_action_key_reused' || prepared.code === 'trade.venue_builder_fee_changed') settled();
        if (prepared.code === 'trade.venue.signer_not_authorised') {
          setSaid({ tone: 'alert', text: t('orderKeyEnded'), code: prepared.code });
          return reread();
        }
        return refused(prepared);
      }
      const signature = await signWithSessionKey(key, prepared.data.prepared);
      const sent = await venue.submit(prepared.data.actionKey, signature);
      if (!sent.ok) {
        if (!wentNowhere(sent) && (sent.reason === 'error' || sent.reason === 'not_mounted')) settled();
        return refused(sent);
      }
      const outcome = sent.data.outcome;
      if (!outcome.definite) return setSaid({ tone: 'status', text: t('orderUncertain') });
      settled();
      if (!outcome.accepted) {
        if (outcome.refusal.code === 'signer_not_authorised') {
          setSaid({ tone: 'alert', text: t('orderKeyEnded'), code: `trade.venue.${outcome.refusal.code}` });
          return reread();
        }
        return setSaid({
          tone: 'alert',
          text: t('orderRefused', { detail: outcome.refusal.detail }),
          code: `trade.venue.${outcome.refusal.code}`,
        });
      }
      const status = outcome.order?.status ?? 'accepted';
      setPlaced((list) => [...list, { key: pending.key, status }]);
      setSaid({ tone: 'status', text: t('orderPlaced', { venue: venueName, status }) });
    });

  if (door.resource.status === 'loading') return null;
  if (!doorReady) {
    const down = door.resource.status === 'ready' && door.resource.data.enabled;
    return (
      <section aria-label={t('sessionTitle')} data-panel="trading-session" data-session-state="off">
        <h2>{t('sessionTitle')}</h2>
        <p>{down ? t('sessionDown') : t('sessionOff')}</p>
      </section>
    );
  }

  if (session.resource.status === 'failed') {
    const failure = session.resource.failure;
    return (
      <section aria-label={t('sessionTitle')} data-panel="trading-session" data-session-state="unread">
        <h2>{t('sessionTitle')}</h2>
        <p role="alert">
          {t('sessionReadFailed', { reason: failure.message || t('otherBody') })}
          {failure.code ? (
            <>
              {' '}
              <RefusalReference code={failure.code} />
            </>
          ) : null}
        </p>
      </section>
    );
  }

  const state = current?.state ?? 'none';
  const time = (iso: string | null) => (iso ? stamp(iso, timeZone) : '');
  const onNow = state === 'live' && use === 'use';
  const why =
    state === 'live' && use !== 'use'
      ? t('sessionNotHere')
      : state === 'expired'
        ? t('sessionExpired')
        : state === 'ended'
          ? t('sessionEnded')
          : state === 'replaced'
            ? current?.replacedBy === 'another_sign_in'
              ? t('sessionReplacedOther')
              : t('sessionReplacedHere')
            : state === 'approving'
              ? t('sessionApproving')
              : state === 'refused'
                ? t('sessionRefused', { detail: current?.refusal?.detail ?? '' })
                : null;

  return (
    <section
      aria-label={t('sessionTitle')}
      data-panel="trading-session"
      data-session-state={!sessionRead ? 'reading' : onNow ? 'on' : state}
    >
      <h2>{t('sessionTitle')}</h2>
      <p>{t('sessionVenue', { venue: venueName })}</p>
      <section aria-label={t('builderTitle')}>
        <h3>{t('builderTitle')}</h3>
        {doorReady.builder ? (
          <>
            <p>{t('builderNote', { fee: doorReady.builder.feeBps })}</p>
            {builderApproved ? (
              <p data-builder-approved>{t('builderApproved')}</p>
            ) : approval.resource.status === 'loading' ? (
              <p role="status" data-builder-reading>
                {t('builderReading')}
              </p>
            ) : (
              <Button tone={tone(true)} disabled={busy || !client} onClick={() => void approveBuilder()}>
                {t('builderApprove')}
              </Button>
            )}
          </>
        ) : (
          <p>{t('builderUnset')}</p>
        )}
      </section>
      {orphaned ? (
        orphanedRead.resource.status === 'loading' ? (
          <p role="status" data-order-checking>
            {t('orderChecking', { venue: venueName })}
          </p>
        ) : (
          <div data-order-uncertain-reload>
            <p role="alert">
              {t('orderMaybeOpen', { venue: venueName })} <a href="/trade/orders?product=venue&view=open">{t('orderOpenOrders')}</a>
            </p>
            <Button tone="secondary" disabled={busy} onClick={() => setOrderCheckEpoch((n) => n + 1)}>
              {t('orderCheckAgain')}
            </Button>{' '}
            <Button
              tone="secondary"
              disabled={busy}
              onClick={() => {
                dropUncertainOrder(userId);
                setUncertain(null);
              }}
            >
              {t('orderDismissUncertain')}
            </Button>
          </div>
        )
      ) : null}
      {onNow && current ? (
        <>
          <p role="status">{t('sessionLive', { venue: venueName })}</p>
          <dl>
            <div>
              <dt>{t('sessionKey')}</dt>
              <dd data-session-key>{current.agentAddress}</dd>
            </div>
            <div>
              <dt>{t('sessionUntil')}</dt>
              <dd>
                <time dateTime={current.validUntil ?? ''} data-testid="session-expires">
                  {time(current.validUntil)}
                </time>
              </dd>
            </div>
          </dl>
          <p>{t('withdrawNever')}</p>
          <section aria-label={t('orderTitle')}>
            <h3>{t('orderTitle')}</h3>
            <label>
              {t('orderMarket')}{' '}
              <select value={symbol} onChange={(e) => setOrder({ ...order, symbol: e.target.value })}>
                {spot.map((m) => (
                  <option key={m.symbol} value={m.symbol}>
                    {m.symbol}
                  </option>
                ))}
              </select>
            </label>{' '}
            <label>
              {t('orderSide')}{' '}
              <select value={order.side} onChange={(e) => setOrder({ ...order, side: e.target.value })}>
                <option value="buy">{t('orderBuy')}</option>
                <option value="sell">{t('orderSell')}</option>
              </select>
            </label>{' '}
            <label>
              {t('orderAmount')}{' '}
              <input inputMode="decimal" value={order.amount} onChange={(e) => setOrder({ ...order, amount: e.target.value })} />
            </label>{' '}
            <label>
              {t('orderPrice')}{' '}
              <input inputMode="decimal" value={order.price} onChange={(e) => setOrder({ ...order, price: e.target.value })} />
            </label>{' '}
            <Button tone={tone(true)} disabled={busy || !symbol || !builderApproved || orphaned !== null} onClick={() => void place()}>
              {t('orderPlace')}
            </Button>
            {placed.length ? (
              <ol data-session-orders>
                {placed.map((p) => (
                  <li key={p.key} data-order-key={p.key}>
                    {p.status}
                  </li>
                ))}
              </ol>
            ) : null}
          </section>
          <Button tone={tone(false)} disabled={busy || !client} onClick={() => void end()}>
            {t('sessionEnd')}
          </Button>
        </>
      ) : (
        <>
          {why ? <p role="status">{why}</p> : <p>{t('sessionAbout', { venue: venueName })}</p>}
          {!sessionRead ? <p role="status">{t('sessionReading')}</p> : null}
          <Button
            tone={tone(builderApproved || !doorReady.builder)}
            disabled={busy || !client || !sessionRead}
            onClick={() => void start()}
          >
            {state === 'none' || state === 'awaiting_signature' || state === 'approving' ? t('sessionStart') : t('sessionStartNew')}
          </Button>
        </>
      )}
      {said ? (
        <p role={said.tone === 'alert' ? 'alert' : 'status'} data-session-said>
          {said.text}
          {said.code ? (
            <>
              {' '}
              <RefusalReference code={said.code} />
            </>
          ) : null}
        </p>
      ) : null}
    </section>
  );
}
