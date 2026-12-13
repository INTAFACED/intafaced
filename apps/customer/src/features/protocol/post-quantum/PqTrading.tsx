import { useMemo, useState, type ReactNode } from 'react';
import { privateKeyToAccount } from 'viem/accounts';
import { Lines, PanelKeys, PLine, Skel, StatusWord, TextField, Sheet } from '@intafaced/ui/app';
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
import { Addr, PressKey, Unread, when } from './pq-parts';
import { POST_QUANTUM_PATH } from './signing-link';
import { dropTrip, freshTradingKey, keepLiveKey, keepTrip, liveTradingKey, pqOrderKey, readTrip, type PqLiveKey } from './pq-trading-key';
import { marketName } from '../../../data';

type Failed = Extract<ApiResult<unknown>, { ok: false }>;
type T = ReturnType<typeof postQuantumCopy.useCopy>['t'];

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

const LISTED_WITHIN_MS = 20_000;
const LISTED_POLL_MS = 1_000;
const MAX_LISTED_ATTEMPTS = Math.ceil(LISTED_WITHIN_MS / LISTED_POLL_MS) + 2;

async function listedBy(read: () => Promise<ApiResult<{ value: readonly { address: string }[] }>>, key: string): Promise<boolean> {
  const until = Date.now() + LISTED_WITHIN_MS;
  for (let attempt = 0; attempt < MAX_LISTED_ATTEMPTS; attempt += 1) {
    const listed = await read();
    if (listed.ok && listed.data.value.some((a) => a.address.toLowerCase() === key)) return true;
    if (Date.now() > until) return false;
    await new Promise((resolve) => setTimeout(resolve, LISTED_POLL_MS));
  }
  return false;
}

const statusOf = (raw: string): Placed['status'] => (raw === 'open' || raw === 'resting' || raw === 'accepted' ? 'resting' : raw);

export function PqTrading(props: {
  api: ApiClient;
  userId: string;
  account: ProtocolPqAccount;
  sheetRefusal?: ReactNode;
  onClose: () => void;
  onRefusal: (r: Refusal | null) => void;
}) {
  const { api, userId, account, sheetRefusal, onClose, onRefusal } = props;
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

  const start = () =>
    once('starting', async () => {
      const key = freshTradingKey();
      const prepared = await pq.tradingKeyPrepare(key.address, Date.now() + KEY_HOURS * 3_600_000);
      if (!prepared.ok) return refused(t('tradingTitleRefused'), prepared);
      const visit = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
      const { name, deadline } = prepared.data;
      keepTrip({ visit, userId, account: owner, ...key, name, deadline, previous: live?.address ?? null });
      leaveTo(approvalLink(window.location.origin, visit, approvalFrom(prepared.data, account)));
    });

  useWhenSet(back, ({ trip, signed }) => {
    navigate(POST_QUANTUM_PATH, true);
    void once('approving', async () => {
      const approved = await pq.tradingKeyApprove({ key: trip.address, name: trip.name, deadline: trip.deadline, ...signed });
      dropTrip();
      if (!approved.ok) return refused(t('tradingTitleRefused'), approved);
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
    <div data-pq-trading>
      <Sheet title={t('tradingTitle')} onClose={onClose} test={ready?.test ?? false}>
        {sheetRefusal}
        <PLine>{t('tradingAbout')}</PLine>
        {!ready ? (
          door.resource.status === 'loading' ? (
            <Skel rows={1} label={t('reading')} />
          ) : door.resource.status === 'failed' ? (
            <Unread name={t('doorUnread')} onRetry={door.reload} />
          ) : (
            <p className="app-pline" data-pq-door="off">
              {t('doorOff')}
            </p>
          )
        ) : (
          <>
            {busy === 'approving' ? (
              <p role="status" className="app-pline">
                {t('approving')}
              </p>
            ) : null}
            {live ? (
              <TradingKey
                live={live}
                listed={ours}
                read={agents.resource.status}
                oldStillListed={oldStillListed}
                onRetry={agents.reload}
                t={t}
              />
            ) : null}
            <PanelKeys>
              <PressKey off={busy !== null} busy={busy === 'starting'} onPress={() => void start()}>
                {live ? t('startAgain') : t('startTrading')}
              </PressKey>
            </PanelKeys>
            {live && ours ? (
              <section className="app-optrow" data-pq-order aria-label={t('orderTitle')}>
                <h3 className="app-head">{t('orderTitle')}</h3>
                {markets.resource.status === 'failed' ? (
                  <Unread name={t('marketsUnread')} onRetry={markets.reload} />
                ) : symbol ? (
                  <p className="app-label app-t2">{t('orderAbout', { market: marketName(symbol) })}</p>
                ) : null}
                <TextField
                  label={t('orderPrice')}
                  inputMode="decimal"
                  autoComplete="off"
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                />
                <TextField
                  label={t('orderAmount')}
                  inputMode="decimal"
                  autoComplete="off"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
                <div>
                  <PressKey off={busy !== null || !symbol} busy={busy === 'placing'} onPress={() => void place()}>
                    {t('placeOrder')}
                  </PressKey>
                </div>
                {placed.length > 0 ? (
                  <ul className="app-rows" data-pq-orders>
                    {placed.map((order) => (
                      <li key={order.key} data-pq-order-status={order.status}>
                        <div className="app-heldrow">
                          <StatusWord tone={order.status === 'resting' ? 'waiting' : 'plain'}>
                            {order.status === 'resting' ? t('resting') : order.status === 'cancelled' ? t('cancelled') : order.status}
                          </StatusWord>
                          {order.status === 'resting' ? (
                            <PressKey off={busy !== null} busy={busy === `cancel:${order.key}`} onPress={() => void cancel(order)}>
                              {t('cancelOrder')}
                            </PressKey>
                          ) : null}
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </section>
            ) : null}
          </>
        )}
      </Sheet>
    </div>
  );
}

function TradingKey(props: {
  live: PqLiveKey;
  listed: { address: string; validUntil: string | null } | null;
  read: 'loading' | 'ready' | 'failed';
  oldStillListed: boolean;
  onRetry: () => void;
  t: T;
}) {
  const { live, listed, read, oldStillListed, onRetry, t } = props;
  const until = listed?.validUntil ? new Date(listed.validUntil) : null;
  const status = listed ? 'approved' : read === 'loading' ? 'reading' : read === 'failed' ? 'unread' : 'not_listed';
  const words = {
    approved: t('keyApproved'),
    reading: t('reading'),
    unread: t('keyUnread'),
    not_listed: t('keyNotListed'),
  }[status];
  return (
    <div data-pq-trading-key={live.address}>
      <Lines
        lines={[
          { label: t('tradingKey'), value: <Addr>{live.address}</Addr> },
          { label: t('keyStatus'), value: <span data-pq-key-status={status}>{words}</span> },
          ...(until ? [{ label: t('keyUntil'), value: <span data-pq-key-until={until.toISOString()}>{when(until)}</span> }] : []),
          ...(live.previous && read === 'ready'
            ? [
                {
                  label: t('oldKey'),
                  value: <span data-pq-old-key={live.previous}>{oldStillListed ? t('oldKeyListed') : t('oldKeyRefused')}</span>,
                },
              ]
            : []),
        ]}
      />
      {status === 'unread' ? <Unread name={t('agentsUnread')} onRetry={onRetry} /> : null}
    </div>
  );
}
