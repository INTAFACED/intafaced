import { useMemo, useRef, useState } from 'react';
import { Button } from '@intafaced/ui/lit';
import { Tag } from '@intafaced/ui/lit';
import type { ProtocolEmbeddedWalletRecord } from '@intafaced/contracts/protocol-embedded-wallet';
import { tradingMarketsSchema } from '@intafaced/contracts/protocol-trading-session';
import type { ApiClient, ApiResult } from '../../../shared/api';
import { useWhenSet } from '../../../shared/outside';
import { useResource } from '../../../shared/resource';
import type { embeddedWalletCopy } from './embedded-wallet-copy';
import type { ClientFailure, EmbeddedWalletClient } from './provider-client';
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
  matchesOwnerActionTypedData,
  orderKey,
  readUncertainOrder,
  signWithSessionKey,
  type ExpectedOwnerAction,
  type HeldKey,
  type OrderByKey,
  type Prepared,
  type SessionStatus,
  type SessionView,
  type SubmitAnswer,
  type UncertainOrder,
} from './trading-session';
import { localeDateTime } from '@intafaced/i18n/display';

type T = ReturnType<typeof embeddedWalletCopy.useCopy>['t'];
type Failed = Extract<ApiResult<unknown>, { ok: false }>;

/** `a >= b` for two non-negative decimal strings, exactly (no floating point). */
export function decimalAtLeast(a: string, b: string): boolean {
  const scaled = (v: string) => {
    const m = /^(\d+)(?:\.(\d{1,18}))?$/.exec(v.trim());
    if (!m) return null;
    return BigInt(m[1]!) * 10n ** 18n + BigInt((m[2] ?? '').padEnd(18, '0'));
  };
  const x = scaled(a);
  const y = scaled(b);
  return x !== null && y !== null && x >= y;
}

/** What this section says after a press, in its own words. */
type Said = { tone: 'status' | 'alert'; text: string; code?: string };

/**
 * J-wallet-22 #8 in the wallet room: the trading session. One approval, signed by the person's wallet at its provider
 * after the passkey, for a fresh session key made on this device; two (or any number of) orders signed by that key with
 * no second prompt; End trading session (the wallet's revoke) or the expiry ends it; a new session is a new key.
 * The orders are the venue's own, through svc-trade's user-venue door (`/api/v1/venue/*`), and every figure is the
 * venue's: TEST on a TEST venue.
 */
export function TradingSession(props: {
  api: ApiClient;
  userId: string;
  wallet: ProtocolEmbeddedWalletRecord;
  client: EmbeddedWalletClient | null;
  providerFailure: (failure: ClientFailure) => string;
  t: T;
}) {
  const { api, userId, wallet, client, providerFailure, t } = props;
  const owner = wallet.address.toLowerCase();
  const venue = useMemo(() => createTradingSessionApi(api), [api]);
  const [epoch, setEpoch] = useState(0);
  const door = useResource((signal) => venue.door(signal), `venue-door:${userId}`);
  const doorReady =
    door.resource.status === 'ready' && door.resource.data.enabled && door.resource.data.available ? door.resource.data : null;
  const [held, setHeld] = useState<HeldKey | null>(() => heldKey(userId));
  // Each read of the session: when it is live under a key another of the person's tabs holds, this tab takes that key
  // too (the venue keeps one per account), so no tab needs its own approval.
  const session = useResource(
    async (signal): Promise<ApiResult<SessionStatus | null>> => {
      if (!doorReady) return { ok: true, data: null };
      const answer = await venue.session(owner, signal);
      if (answer.ok) {
        const kept = heldKey(userId);
        const next = bindLiveKey(userId, answer.data.current, kept) ?? (await joinLiveSession(userId, answer.data.current, kept));
        if (next && !signal.aborted) setHeld(next);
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
  // The key this tab just made for a session it is starting: kept while the read still names the session before it, and
  // judged like any other key once a read names it (or the start was refused).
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
  // Until this sign-in's session has been read, no session action is offered: a press then could not know whether an
  // approval is still out (to be read back, never a second key) or a session is already on.
  const sessionRead = session.resource.status === 'ready';
  const current: SessionView | null = read?.current ?? null;
  // Judged only against a real read of this sign-in's session: never while the door or the read is still loading.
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

  /** The wallet signs a prepared owner action at its provider, after the passkey; the door sends it. */
  async function ownerSigns(
    prepared: Prepared,
    expected: ExpectedOwnerAction | null,
  ): Promise<{ status: 'sent'; data: SubmitAnswer } | { status: 'mismatch' | 'failed' }> {
    if (!doorReady) return { status: 'failed' };
    let signature = { digest: prepared.prepared.digest, signature: '0x', signedBy: owner };
    // An action the wallet already signed is re-sent with its stored signature: the wallet is not asked again.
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
        setSaid({ tone: 'alert', text: t('sessionPayloadMismatch') });
        return { status: 'mismatch' };
      }
      const signed = await client.signTypedData(wallet.providerWalletId, prepared.prepared.typedData);
      if (!signed.ok) {
        setSaid({ tone: 'alert', text: providerFailure(signed.failure) });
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
      // A session live under a key another of the person's tabs holds is joined: a new key would take that tab's away.
      const joined = await joinLiveSession(userId, current, held);
      if (joined) {
        setHeld(joined);
        return reread();
      }
      // The key for an approval still out is the same key, so a retry is the same approval. An approval that was sent
      // with no answer, whose key this tab does not hold (a closed tab), is read back by sending the stored approval
      // again, with no new prompt; the venue's answer then decides. Otherwise a new key.
      const readBack = use !== 'pending' && current?.state === 'approving';
      const createdFresh = !(use === 'pending' && held) && !readBack;
      const key = use === 'pending' && held ? held : readBack ? null : freshKey(userId);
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
      // A refusal, or an answer that is not definite, is read back from the venue by the re-read below: the session's
      // own state says it (refused, approving, or live when the venue lists the key).
      reread();
    });

  const end = () =>
    once(async () => {
      if (!current || !held || use !== 'use') return;
      const ending = await venue.end(owner);
      if (!ending.ok) return refused(ending);
      const result = await ownerSigns(ending.data, { kind: 'revoke_agent', agentAddress: held.address });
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
      // An order sent with no definite answer is re-sent as that same order (one business key, one venue order); a new
      // order takes the next ticket, kept with the key so no press reuses one.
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
      /** A definite answer for this ticket: the next order takes the next one. */
      const settled = () => {
        clearUncertain();
        keep({ ...key, pendingOrder: null, nextTicket: key.nextTicket + 1 });
      };
      setUncertain(keepUncertainOrder(userId, { key: pending.key, owner }));
      keep({ ...key, pendingOrder: pending });
      const prepared = await venue.prepare({ owner, signer: { role: 'agent', address: key.address }, intent: pending.intent });
      if (!prepared.ok) {
        // Nothing was stored under the key when a fresh order's prepare was refused: the same ticket serves the next order.
        if (!hadPending && prepared.reason !== 'uncertain') {
          clearUncertain();
          keep({ ...key, pendingOrder: null });
        }
        // The ticket's key already holds another order (or one stored under the old builder fee): the next order takes
        // the next ticket, never this one again.
        if (prepared.code === 'trade.venue_action_key_reused' || prepared.code === 'trade.venue_builder_fee_changed') settled();
        if (prepared.code === 'trade.venue.signer_not_authorised') {
          setSaid({ tone: 'alert', text: t('orderKeyEnded'), code: prepared.code });
          return reread();
        }
        return refused(prepared);
      }
      // The session key signs it here: no passkey, no provider.
      const signature = await signWithSessionKey(key, prepared.data.prepared);
      const sent = await venue.submit(prepared.data.actionKey, signature);
      if (!sent.ok) {
        // A definite refusal of the send (a 4xx): this order is never sent again; the next press is a new order. With no
        // definite answer (no answer, a 5xx), the same order is sent again.
        if (sent.reason === 'error' || sent.reason === 'not_mounted') settled();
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
          {failure.code ? <> ({failure.code})</> : null}
        </p>
      </section>
    );
  }

  const state = current?.state ?? 'none';
  const time = (iso: string | null) => (iso ? localeDateTime(new Date(iso)) : '');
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
      <p>
        {t('sessionVenue', { venue: venueName })}{' '}
        {doorReady.test ? (
          <Tag tone="neutral" data-venue-test-label>
            TEST
          </Tag>
        ) : null}
      </p>
      <section aria-label={t('builderTitle')}>
        <h3>{t('builderTitle')}</h3>
        {doorReady.builder ? (
          <>
            <p>{t('builderNote', { fee: doorReady.builder.feeBps })}</p>
            {builderApproved ? (
              <p data-builder-approved>{t('builderApproved')}</p>
            ) : approval.resource.status === 'loading' ? (
              // Not read yet: offering Approve now could ask the wallet for an approval it has already given.
              <p role="status" data-builder-reading>
                {t('builderReading')}
              </p>
            ) : (
              <Button tone="primary" disabled={busy || !client} onClick={() => void approveBuilder()}>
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
            <Button tone="primary" disabled={busy || !symbol || !builderApproved || orphaned !== null} onClick={() => void place()}>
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
          <Button tone="primary" disabled={busy || !client} onClick={() => void end()}>
            {t('sessionEnd')}
          </Button>
        </>
      ) : (
        <>
          {why ? <p role="status">{why}</p> : <p>{t('sessionAbout', { venue: venueName })}</p>}
          {!sessionRead ? <p role="status">{t('sessionReading')}</p> : null}
          <Button tone="primary" disabled={busy || !client || !sessionRead} onClick={() => void start()}>
            {state === 'none' || state === 'awaiting_signature' || state === 'approving' ? t('sessionStart') : t('sessionStartNew')}
          </Button>
        </>
      )}
      {said ? (
        <p role={said.tone === 'alert' ? 'alert' : 'status'} data-session-said>
          {said.text}
          {said.code ? <> ({said.code})</> : null}
        </p>
      ) : null}
    </section>
  );
}
