import { useImperativeHandle, useRef, useState, type Ref } from 'react';
import { Button } from '@intafaced/ui/lit';
import { displayAmount } from '../../../../shared/money';
import { usePreferences } from '../../../../shared/preferences';
import { stamp } from '../../../../shared/time';
import { draftId, keys, type VenueMarket, type VenueOrder, type VenuePosition } from '../../venue-api';
import { orderPrice, outcomeText, useDeskSigning, useVenueApi, type RunAction } from '../../venue/VenueKit';
import { venueCopy } from '../../venue/venue-copy';
import { futuresVenueCopy } from './venue-copy';
import { flattenHowWords } from './flatten-words';
import {
  cancelsGoneAreDone,
  exitDoorKeysOf,
  guardStillNeeded,
  laterOf,
  legAnswer,
  planLegs,
  verdictOf,
  type FlattenLeg,
  type FlattenVerdict,
} from './flatten-logic';

const FLATTEN_HOLD_MS = 650;

function flattenCancelKey(base: string, draft: string, tries: number): string {
  return `${base}:flat${draft}${tries > 1 ? `:${tries}` : ''}`;
}

export interface FlattenHoldHandle {
  start(only?: string | null): void;
  stop(): void;
}

export function FlattenHold({
  positions,
  orders,
  markets,
  owner,
  run,
  closeSlippageBps,
  closeWorst,
  cancelsPerAction,
  heldKey,
  venueName,
  onSettled,
  handle,
}: {
  positions: readonly VenuePosition[] | null;
  orders: readonly VenueOrder[];
  markets: readonly VenueMarket[];
  owner: string;
  run: RunAction;
  closeSlippageBps: number | null;
  closeWorst: (position: VenuePosition, tick: string, closeSlippageBps: number | null) => string;
  cancelsPerAction: number | null;
  heldKey: (venueClientOrderId: string) => string | undefined;
  venueName: string;
  onSettled: () => void;
  handle?: Ref<FlattenHoldHandle>;
}) {
  const { t } = futuresVenueCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const { timeZone } = usePreferences();
  const venue = useVenueApi();
  const signing = useDeskSigning();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const running = useRef(false);
  const [holding, setHolding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [legs, setLegs] = useState<readonly FlattenLeg[]>([]);
  const [verdict, setVerdict] = useState<FlattenVerdict | null>(null);
  const live = useRef<FlattenLeg[]>([]);
  const unanswered = useRef(new Map<string, string>());
  const closeId = (p: VenuePosition) => `${p.symbol}:${p.side}:${p.size}`;
  const exitDoorKeys = useRef(new Map<string, string>());
  const flatDraft = useRef('');
  const onlyMarket = useRef<string | null>(null);
  const [scoped, setScoped] = useState<string | null>(null);

  const unread = positions === null;
  const anything = unread || positions.length > 0 || orders.length > 0;
  const sessionSigns = signing?.live != null;

  const show = (next: FlattenLeg[]) => {
    live.current = next;
    setLegs(next);
  };
  const update = (id: string, change: Partial<FlattenLeg>) =>
    show(live.current.map((l) => (l.id === id ? ({ ...l, ...change } as FlattenLeg) : l)));
  const tickOf = (symbol: string) => markets.find((m) => m.symbol === symbol)?.tickSize ?? null;

  async function readAccount() {
    const [p, o] = await Promise.all([venue.positions(owner), venue.openOrders(owner)]);
    if (!p.ok) return { failed: p.message };
    if (!o.ok) return { failed: o.message };
    return { positions: p.data.value, orders: o.data.value, readAt: laterOf(p.data.asOf, o.data.asOf) };
  }

  async function send(leg: FlattenLeg, opts: { retry: boolean }) {
    update(leg.id, { state: sessionSigns ? 'sent' : 'signing', reason: null });
    const onSigned = () => update(leg.id, { state: 'sent' });
    const words = {
      notFilled: (status: string) => t('Flatten not filled', { status }),
      other: (r: Parameters<typeof outcomeText>[1]) => outcomeText(v, r),
    };
    if (leg.kind === 'cancel') {
      const id = leg.order.venueClientOrderId!;
      const key = heldKey(id) ?? exitDoorKeys.current.get(id.toLowerCase());
      const tries = leg.tries + 1;
      const answer = key
        ? await run(
            { kind: 'cancel_order', symbol: leg.symbol, clientOrderKey: key },
            { actionKey: flattenCancelKey(keys.cancel(key), flatDraft.current, tries), onSigned, removesStop: true },
          )
        : (cancelsPerAction ?? 0) >= 1
          ? await run(
              { kind: 'cancel_orders', orders: [{ symbol: leg.symbol, venueClientOrderId: id }] },
              {
                actionKey: keys.cancelBatch(owner, flattenCancelKey(`flatten-${id.slice(2)}`, flatDraft.current, tries)),
                onSigned,
                removesStop: true,
              },
            )
          : null;
      if (answer === null) return update(leg.id, { state: 'failed', reason: t('Flatten cancel not offered', { venue: venueName }), tries });
      const { state, reason } = legAnswer(leg, answer, words);
      if (state !== 'unknown') return update(leg.id, { state, reason, tries });
      const back = await venue.orderByClientId(owner, id).catch(() => null);
      const still = back?.ok ? back.data.value : undefined;
      return update(leg.id, {
        state: still === undefined ? 'unknown' : still === null || still.status !== 'open' ? 'done' : 'failed',
        reason: still === undefined ? t('Flatten unknown') : still && still.status === 'open' ? t('Flatten still open') : null,
        tries,
      });
    }
    const p = leg.position;
    const answer = await run(
      {
        kind: 'place_order',
        symbol: p.symbol,
        side: p.side === 'long' ? 'sell' : 'buy',
        type: 'market',
        amount: p.size,
        price: leg.worst,
        timeInForce: 'IOC',
        reduceOnly: true,
        clientOrderKey: leg.clientOrderKey,
        builderFee: null,
      },
      opts.retry && leg.refused ? { retryRefused: true, onSigned } : { onSigned },
    );
    const { state, reason, refused } = legAnswer(leg, answer, words);
    if (state !== 'unknown') {
      unanswered.current.delete(closeId(p));
      return update(leg.id, { state, reason, refused });
    }
    const id = answer.kind === 'unknown' ? answer.clientOrderId : null;
    const back = id ? await venue.orderByClientId(owner, id).catch(() => null) : null;
    const order = back?.ok ? back.data.value : undefined;
    if (order) unanswered.current.delete(closeId(p));
    else unanswered.current.set(closeId(p), leg.clientOrderKey);
    return update(leg.id, {
      state: order?.status === 'filled' ? 'done' : order ? 'failed' : 'unknown',
      reason: order?.status === 'filled' ? null : order ? t('Flatten not filled', { status: order.status }) : t('Flatten unknown'),
      refused: false,
    });
  }

  async function settle() {
    const read = await readAccount();
    if (!('failed' in read)) show(cancelsGoneAreDone(live.current, read.orders));
    setVerdict(verdictOf(read, onlyMarket.current));
    onSettled();
  }

  async function guarded(work: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setVerdict({ kind: 'running' });
    try {
      await work();
      await settle();
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  const flatten = () =>
    guarded(async () => {
      const [read, exits] = await Promise.all([readAccount(), venue.protections(owner).catch(() => null)]);
      if (exits?.ok) exitDoorKeys.current = exitDoorKeysOf(exits.data.protections);
      const nowOrders = 'failed' in read ? orders : read.orders;
      if ('failed' in read && positions === null) return;
      const nowPositions = 'failed' in read ? (positions ?? []) : read.positions;
      const draft = draftId();
      flatDraft.current = draft;
      const plan = planLegs(
        nowOrders,
        nowPositions,
        (p) => {
          const tick = tickOf(p.symbol);
          return {
            clientOrderKey: unanswered.current.get(closeId(p)) ?? keys.close(owner, p.symbol, `flat${draft}`),
            worst: tick ? closeWorst(p, tick, closeSlippageBps) : p.markPrice,
          };
        },
        onlyMarket.current,
      );
      show(plan);
      for (const leg of plan) await sendOrKeep(leg);
    });

  async function sendOrKeep(leg: FlattenLeg) {
    if (!guardStillNeeded(live.current, leg)) return send(leg, { retry: false });
    update(leg.id, { state: 'kept', reason: t('Flatten kept') });
  }

  async function sendKept(symbol: string) {
    for (const leg of live.current.filter((l) => l.kind === 'cancel' && l.symbol === symbol && l.state === 'kept')) await sendOrKeep(leg);
  }

  const retry = (leg: FlattenLeg) =>
    guarded(async () => {
      if (leg.kind === 'close' && !leg.refused) {
        const read = await readAccount();
        const now = 'failed' in read ? null : read.positions.find((p) => p.symbol === leg.symbol && p.side === leg.position.side);
        if (!now) {
          update(leg.id, { state: 'done', reason: null });
          return sendKept(leg.symbol);
        }
        const tick = tickOf(now.symbol);
        const next: FlattenLeg = {
          ...leg,
          position: now,
          clientOrderKey: keys.close(owner, now.symbol, `flat${draftId()}`),
          worst: tick ? closeWorst(now, tick, closeSlippageBps) : now.markPrice,
        };
        update(leg.id, next);
        await send(next, { retry: false });
        return sendKept(leg.symbol);
      }
      await send(leg, { retry: true });
      if (leg.kind === 'close') await sendKept(leg.symbol);
    });

  const start = (only: string | null = null) => {
    if (running.current || timer.current || positions === null) return;
    if (only === null ? !anything : !positions.some((p) => p.symbol === only) && !orders.some((o) => o.symbol === only)) return;
    onlyMarket.current = only;
    setScoped(only);
    setHolding(true);
    timer.current = setTimeout(() => {
      timer.current = null;
      setHolding(false);
      void flatten();
    }, FLATTEN_HOLD_MS);
  };
  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setHolding(false);
  };
  const pct = closeSlippageBps === null ? null : String(closeSlippageBps / 100);
  useImperativeHandle(handle, () => ({ start, stop }));
  if (!anything && legs.length === 0) return null;

  return (
    <div className="xd-flatten" data-testid="venue-flatten">
      <Button
        tone="secondary"
        className="xd-hold"
        data-holding={holding || undefined}
        aria-disabled={busy || !anything || unread || undefined}
        aria-describedby="venue-flatten-how"
        onPointerDown={() => start()}
        onPointerUp={stop}
        onPointerLeave={stop}
        onPointerCancel={stop}
        onKeyDown={(e) => {
          if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
            e.preventDefault();
            start();
          }
        }}
        onKeyUp={stop}
      >
        {busy ? t('Flattening') : t('Flatten')}
      </Button>
      {verdict && verdict.kind !== 'running' ? (
        <p role="status" data-testid="venue-flatten-verdict" data-verdict={verdict.kind}>
          {verdict.kind === 'clear' ? (
            <>
              {scoped === null ? t('All clear', { venue: venueName }) : t('All clear on', { venue: venueName, symbol: scoped })}{' '}
              <time dateTime={verdict.readAt}>{stamp(verdict.readAt, timeZone)}</time>
            </>
          ) : verdict.readFailed ? (
            t('Not all clear read failed', { venue: venueName, detail: verdict.readFailed })
          ) : (
            <>
              {t('Not all clear', {
                markets: verdict.open
                  .map((symbol) => {
                    const why = legs.find((l) => l.symbol === symbol && l.state !== 'done' && l.reason)?.reason;
                    return why ? t('Still open why', { symbol, reason: why }) : symbol;
                  })
                  .join('; '),
                venue: venueName,
              })}{' '}
              {verdict.readAt ? <time dateTime={verdict.readAt}>{stamp(verdict.readAt, timeZone)}</time> : null}
            </>
          )}
        </p>
      ) : null}
      <span id="venue-flatten-how" className="xd-risk-note">
        {unread ? (
          t('Flatten unread')
        ) : (
          <>
            {flattenHowWords({ t }, orders.length, positions.length, pct)}
            {anything ? ` ${sessionSigns ? t('Flatten session signs') : t('Flatten wallet signs')}` : null}
          </>
        )}
      </span>
      {legs.length > 0 ? (
        <ol className="xd-risk-note" data-testid="venue-flatten-legs" aria-label={t('Flatten legs')}>
          {legs.map((leg) => (
            <li key={leg.id} data-leg={leg.kind} data-symbol={leg.symbol} data-state={leg.state}>
              {leg.kind === 'cancel'
                ? t('Flatten cancel line', {
                    symbol: leg.symbol,
                    side: leg.order.side,
                    amount: displayAmount(leg.order.remaining),
                    price: displayAmount(orderPrice(leg.order)),
                  })
                : t('Flatten close line', {
                    symbol: leg.symbol,
                    side: leg.position.side,
                    size: displayAmount(leg.position.size),
                    worst: displayAmount(leg.worst),
                    pct: pct ?? '—',
                    mark: displayAmount(leg.position.markPrice),
                  })}{' '}
              <span data-testid="venue-flatten-leg-state">{t(`Flatten state ${leg.state}`)}</span>
              {leg.reason ? <span data-testid="venue-flatten-leg-reason">{t('Flatten reason', { reason: leg.reason })}</span> : null}
              {leg.state === 'failed' && !busy ? (
                <Button tone="secondary" size="sm" onClick={() => void retry(leg)}>
                  {t('Flatten retry', { symbol: leg.symbol })}
                </Button>
              ) : null}
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}
