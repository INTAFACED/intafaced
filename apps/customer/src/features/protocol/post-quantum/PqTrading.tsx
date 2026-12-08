import { localeDateTime } from '@intafaced/i18n/display';
import { useMemo, useState } from 'react';
import { privateKeyToAccount } from 'viem/accounts';
import { Button, Field, Tag } from '@intafaced/ui/lit';
import type { Refusal } from '@intafaced/ui/lit/templates';
import type { ProtocolPqAccount } from '@intafaced/contracts/protocol-pq-account';
import { tradingMarketsSchema } from '@intafaced/contracts/protocol-trading-session';
import { leaveTo, navigate } from '../../../app/location';
import type { ApiClient, ApiResult } from '../../../shared/api';
import { useWhenSet } from '../../../shared/outside';
import { useResource } from '../../../shared/resource';
import { venueApi } from '../../trade';
import { createTradingSessionApi, type Prepared as TradingPrepared, type VenueSignature } from '../embedded-wallet/trading-session';
import { canonicalAmount } from '../venue-wallet/venue-account-api';
import { approvalFrom, approvalLink, signedBack } from './pq-approval';
import { createPostQuantumApi } from './post-quantum-api';
import { postQuantumCopy } from './post-quantum-copy';
import { POST_QUANTUM_PATH } from './signing-link';
import { dropTrip, freshTradingKey, keepLiveKey, keepTrip, liveTradingKey, pqOrderKey, readTrip, type PqLiveKey } from './pq-trading-key';

type Failed = Extract<ApiResult<unknown>, { ok: false }>;
type T = ReturnType<typeof postQuantumCopy.useCopy>['t'];

/** How long a trading key is approved for: a working day; starting trading again approves a new one. */
const KEY_HOURS = 8;

interface Placed {
  readonly key: string;
  readonly symbol: string;
  readonly status: 'resting' | 'cancelled' | 'filled' | string;
}

const signAs = async (key: PqLiveKey, prepared: TradingPrepared['prepared']): Promise<VenueSignature> => {
  const typed = prepared.typedData as Parameters<ReturnType<typeof privateKeyToAccount>['signTypedData']>[0];
  const signature = await privateKeyToAccount(key.privateKey as `0x${string}`).signTypedData(typed);
  return { digest: prepared.digest, signature, signedBy: key.address };
};

/** How long the room waits for the venue to list a key the account approved: a venue reads its chain every few seconds. */
const LISTED_WITHIN_MS = 20_000;

/** Reads the venue's list of the account's keys until it holds `key`, or the wait is over. */
async function listedBy(read: () => Promise<ApiResult<{ value: readonly { address: string }[] }>>, key: string): Promise<boolean> {
  const until = Date.now() + LISTED_WITHIN_MS;
  for (;;) {
    const listed = await read();
    if (listed.ok && listed.data.value.some((a) => a.address.toLowerCase() === key)) return true;
    if (Date.now() > until) return false;
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
}

const statusOf = (raw: string): Placed['status'] => (raw === 'open' || raw === 'resting' || raw === 'accepted' ? 'resting' : raw);

/**
 * J-wallet-27 #4 in the post-quantum room: trading from the account. Start trading makes a trading key on this device,
 * and one of the person's passkeys approves it on the signing page: one prompt. The account tells the venue, and the room
 * shows the key as the venue lists it, with its expiry. The key then signs orders and cancels here with no prompt, on the
 * account's own venue account; it can't move money out. A new key replaces the old one, which the venue then refuses.
 */
export function PqTrading(props: { api: ApiClient; userId: string; account: ProtocolPqAccount; onRefusal: (r: Refusal | null) => void }) {
  const { api, userId, account, onRefusal } = props;
  const { t } = postQuantumCopy.useCopy();
  const owner = account.address.toLowerCase();
  const pq = useMemo(() => createPostQuantumApi(api), [api]);
  const reads = useMemo(() => venueApi(api), [api]);
  const venue = useMemo(() => createTradingSessionApi(api), [api]);
  const [epoch, setEpoch] = useState(0);
  const [live, setLive] = useState<PqLiveKey | null>(() => liveTradingKey(userId, owner));
  const [back] = useState(() => {
    const trip = readTrip();
    const signed = trip && trip.userId === userId && trip.account === owner ? signedBack(window.location.hash, trip.visit) : null;
    return trip && signed ? { trip, signed } : null;
  });
  const door = useResource((signal) => venue.door(signal), `pq-trading-door:${userId}`);
  const ready = door.resource.status === 'ready' && door.resource.data.enabled && door.resource.data.available ? door.resource.data : null;
  const agents = useResource(
    (signal) => (ready ? reads.agents(owner, signal) : Promise.resolve({ ok: true as const, data: null })),
    `pq-agents:${owner}:${ready ? 'on' : 'off'}:${epoch}`,
  );
  const markets = useResource(
    (signal) => (ready ? api.rest('/venue/markets', tradingMarketsSchema, { signal }) : Promise.resolve({ ok: true as const, data: null })),
    `pq-markets:${ready ? 'on' : 'off'}`,
  );
  const [price, setPrice] = useState('');
  const [amount, setAmount] = useState('');
  const [placed, setPlaced] = useState<Placed[]>([]);
  const [busy, setBusy] = useState<string | null>(back ? 'approving' : null);

  const said = (title: string, body: string, code?: string | null): Refusal => ({
    variant: 'refused',
    title,
    body,
    ...(code ? { reference: code } : {}),
  });
  const refused = (title: string, failure: Failed) =>
    onRefusal(said(title, failure.message && failure.code ? failure.message : t('otherBody'), failure.code));

  async function once(what: string, work: () => Promise<void>) {
    setBusy(what);
    onRefusal(null);
    await work().catch(() => onRefusal({ variant: 'unreachable', title: t('otherTitle'), body: t('otherBody') }));
    setBusy(null);
  }

  /** Start trading: a new key here, then the signing page, where one passkey approves it. */
  const start = () =>
    once('starting', async () => {
      const key = freshTradingKey();
      const prepared = await pq.tradingKeyPrepare(key.address, Date.now() + KEY_HOURS * 24 * 3_600_000);
      if (!prepared.ok) return refused(t('tradingTitleRefused'), prepared);
      const visit = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
      const { name, deadline } = prepared.data;
      keepTrip({ visit, userId, account: owner, ...key, name, deadline, previous: live?.address ?? null });
      leaveTo(approvalLink(window.location.origin, visit, approvalFrom(prepared.data, account)));
    });

  /** Back from the signing page: the account checks the signature and tells the venue. */
  useWhenSet(back, ({ trip, signed }) => {
    navigate(POST_QUANTUM_PATH, true);
    void once('approving', async () => {
      const approved = await pq.tradingKeyApprove({ key: trip.address, name: trip.name, deadline: trip.deadline, ...signed });
      dropTrip();
      if (!approved.ok) return refused(t('tradingTitleRefused'), approved);
      // The chain has the account's approval; the venue takes it from there on its own. It is shown once the venue
      // lists the key, read back from the venue, never taken as done from the chain's receipt.
      await listedBy(() => reads.agents(owner), trip.address);
      const key = keepLiveKey(userId, {
        account: owner,
        address: trip.address,
        privateKey: trip.privateKey,
        name: trip.name,
        nextTicket: 1,
        previous: trip.previous,
      });
      setLive(key);
      setPlaced([]);
      setEpoch((n) => n + 1);
    });
  });

  const listed = agents.resource.status === 'ready' ? (agents.resource.data?.value ?? []) : null;
  const ours = live && listed ? (listed.find((a) => a.address.toLowerCase() === live.address) ?? null) : null;
  const oldStillListed = live?.previous && listed ? listed.some((a) => a.address.toLowerCase() === live.previous) : false;
  const symbol =
    (markets.resource.status === 'ready' ? (markets.resource.data?.value ?? []) : []).find(
      (m) => m.kind === 'spot' && m.orderTypes.includes('limit'),
    )?.symbol ?? null;

  /** One TEST limit buy from the account, signed by the trading key: no prompt. */
  const place = () =>
    once('placing', async () => {
      if (!live || !ours || !symbol) return;
      const p = canonicalAmount(price);
      const a = canonicalAmount(amount);
      if (p === null || a === null || !/[1-9]/.test(p) || !/[1-9]/.test(a))
        return onRefusal(said(t('orderAmountTitle'), t('orderAmountBody')));
      const clientOrderKey = pqOrderKey(userId, live);
      const intent = {
        kind: 'place_order',
        symbol,
        side: 'buy',
        type: 'limit',
        amount: a,
        price: p,
        timeInForce: 'GTC',
        reduceOnly: false,
        clientOrderKey,
        builderFee: null,
      };
      const prepared = await venue.prepare({ owner, signer: { role: 'agent', address: live.address }, intent });
      if (!prepared.ok) return refused(t('orderRefusedTitle'), prepared);
      setLive(keepLiveKey(userId, { ...live, nextTicket: live.nextTicket + 1 }));
      const sent = await venue.submit(prepared.data.actionKey, await signAs(live, prepared.data.prepared));
      if (!sent.ok) return refused(t('orderRefusedTitle'), sent);
      const outcome = sent.data.outcome;
      if (!outcome.definite) return onRefusal(said(t('orderUnknownTitle'), t('orderUnknownBody')));
      if (!outcome.accepted) return onRefusal(said(t('orderRefusedTitle'), outcome.refusal.detail, `trade.venue.${outcome.refusal.code}`));
      setPlaced((list) => [...list, { key: clientOrderKey, symbol, status: statusOf(outcome.order?.status ?? 'accepted') }]);
    });

  const cancel = (order: Placed) =>
    once(`cancel:${order.key}`, async () => {
      if (!live) return;
      const intent = { kind: 'cancel_order', symbol: order.symbol, clientOrderKey: order.key };
      const prepared = await venue.prepare({ owner, signer: { role: 'agent', address: live.address }, intent });
      if (!prepared.ok) return refused(t('cancelRefusedTitle'), prepared);
      const sent = await venue.submit(prepared.data.actionKey, await signAs(live, prepared.data.prepared));
      if (!sent.ok) return refused(t('cancelRefusedTitle'), sent);
      const outcome = sent.data.outcome;
      if (!outcome.definite) return onRefusal(said(t('orderUnknownTitle'), t('orderUnknownBody')));
      if (!outcome.accepted) return onRefusal(said(t('cancelRefusedTitle'), outcome.refusal.detail, `trade.venue.${outcome.refusal.code}`));
      setPlaced((list) => list.map((o) => (o.key === order.key ? { ...o, status: 'cancelled' } : o)));
    });

  return (
    <section data-pq-trading aria-label={t('tradingTitle')}>
      <h2>{t('tradingTitle')}</h2>
      <p>{t('tradingAbout')}</p>
      {!ready ? (
        <p data-pq-door="off">{door.resource.status === 'loading' ? '…' : t('doorOff')}</p>
      ) : (
        <>
          {busy === 'approving' ? <p role="status">{t('approving')}</p> : null}
          {live ? <TradingKey live={live} listed={ours} reading={listed === null} oldStillListed={oldStillListed} t={t} /> : null}
          <Button
            tone={live ? 'secondary' : 'primary'}
            aria-busy={busy === 'starting' || undefined}
            disabled={busy !== null}
            onClick={start}
          >
            {live ? t('startAgain') : t('startTrading')}
          </Button>
          {live && ours ? (
            <section data-pq-order aria-label={t('orderTitle')}>
              <h3>{t('orderTitle')}</h3>
              <p>{t('orderAbout', { market: symbol ?? '' })}</p>
              <Field label={t('orderPrice')} inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
              <Field label={t('orderAmount')} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
              <Button tone="primary" aria-busy={busy === 'placing' || undefined} disabled={busy !== null || !symbol} onClick={place}>
                {t('placeOrder')}
              </Button>
              {placed.length > 0 ? (
                <ul data-pq-orders>
                  {placed.map((order) => (
                    <li key={order.key} data-pq-order-status={order.status}>
                      <Tag tone="neutral">
                        {order.status === 'resting' ? t('resting') : order.status === 'cancelled' ? t('cancelled') : order.status}
                      </Tag>{' '}
                      {order.status === 'resting' ? (
                        <Button disabled={busy !== null} onClick={() => cancel(order)}>
                          {t('cancelOrder')}
                        </Button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>
          ) : null}
        </>
      )}
    </section>
  );
}

/** The trading key as the venue lists it: its address and when it stops working; the key it replaced, refused. */
function TradingKey(props: {
  live: PqLiveKey;
  listed: { address: string; validUntil: string | null } | null;
  reading: boolean;
  oldStillListed: boolean;
  t: T;
}) {
  const { live, listed, reading, oldStillListed, t } = props;
  const until = listed?.validUntil ? new Date(listed.validUntil) : null;
  return (
    <dl className="lt-kv" data-pq-trading-key={live.address}>
      <div>
        <dt>{t('tradingKey')}</dt>
        <dd>{live.address}</dd>
      </div>
      <div>
        <dt>{t('keyStatus')}</dt>
        <dd data-pq-key-status={listed ? 'approved' : reading ? 'reading' : 'not_listed'}>
          {listed ? t('keyApproved') : reading ? '…' : t('keyNotListed')}
        </dd>
      </div>
      {until ? (
        <div>
          <dt>{t('keyUntil')}</dt>
          <dd data-pq-key-until={until.toISOString()}>{localeDateTime(until)}</dd>
        </div>
      ) : null}
      {live.previous ? (
        <div>
          <dt>{t('oldKey')}</dt>
          <dd data-pq-old-key={live.previous}>{oldStillListed ? t('oldKeyListed') : t('oldKeyRefused')}</dd>
        </div>
      ) : null}
    </dl>
  );
}
