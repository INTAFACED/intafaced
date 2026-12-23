import { useRef, useState } from 'react';
import { Button } from '@intafaced/ui/lit';
import { TextField } from '@intafaced/ui/lit/templates';
import { usePolled } from '../../protocol';
import { useFocusOn } from '../../../shared/focus-on';
import { marketName } from '../../../data';
import { signExitOnce, useArmReview, useDropReview } from '../screen/futures/exit-reviews';
import { ArmReview, DropReview } from '../screen/futures/ProtectReview';
import type { CancelTerms } from '../screen/futures/stop-cover';
import { closingSide, protectionClientId } from '../screen/futures/venue-protect-logic';
import { refusalOf, useExitSigner, useSignPrepared } from '../screen/futures/VenueProtect';
import { compareDecimal } from '../../../data/decimal';
import {
  draftId,
  keys,
  type ProtectionRequest,
  type ProtectionView,
  type VenueMarket,
  type VenuePosition,
  type VenueUp,
} from '../venue-api';
import { VENUE_POLL_MS } from '../venue/poll';
import { outcomeText, useVenueApi, useWhenConnected, type ActionResult, type RunAction } from '../venue/VenueKit';
import { venueCopy } from '../venue/venue-copy';
import { Known } from '../venue/volt/VoltVenue';
import { marginRatio, preLiquidationStop } from './positions-math';
import { positionsCopy } from './positions-copy';
import { deskName } from '../venue/desk-name';

const PREFIX = 'pls-';
const idOf = (levelBps: bigint, press: string) => `${PREFIX}${levelBps}-${press}`;
const levelOf = (clientOrderId: string): string | null => {
  const m = /^pls-(\d+)-/.exec(clientOrderId);
  if (!m) return null;
  const bps = BigInt(m[1]!);
  const cents = bps % 100n;
  return cents === 0n ? String(bps / 100n) : `${bps / 100n}.${String(cents).padStart(2, '0').replace(/0$/, '')}`;
};
const bpsOf = (percent: string): bigint | null => {
  const m = /^(\d{1,2})(?:\.(\d{1,2}))?$/.exec(percent.trim());
  return m ? BigInt(m[1]!) * 100n + BigInt((m[2] ?? '').padEnd(2, '0')) : null;
};

export interface PreLiquidationStopView {
  readonly level: string;
  readonly protection: ProtectionView;
}

export function usePreLiquidationStops(owner: string): {
  stops: ReadonlyMap<string, PreLiquidationStopView> | null;
  reload: () => void;
} {
  const venue = useVenueApi();
  const list = usePolled((signal) => venue.protections(owner, signal), `pre-liquidation-stops:${owner}`, VENUE_POLL_MS);
  if (!list.data) return { stops: null, reload: list.reload };
  const stops = new Map<string, PreLiquidationStopView>();
  for (const p of list.data.protections) {
    const level = levelOf(p.clientOrderId);
    if (level === null || p.restsOn !== 'venue' || (p.status !== 'armed' && p.status !== 'triggered')) continue;
    stops.set(p.symbol, { level, protection: p });
  }
  return { stops, reload: list.reload };
}

export function StopOnRow({ stop }: { stop: PreLiquidationStopView | 'unread' | undefined }) {
  const { t } = positionsCopy.useCopy();
  if (!stop || stop === 'unread') return null;
  return (
    <span className="lt-mono" data-testid="pre-liquidation-stop" data-status={stop.protection.status}>
      {t('plsRow', { level: stop.level, trigger: stop.protection.triggerPrice ?? '—' })}
    </span>
  );
}

export function PreLiquidationStopPanel({
  owner,
  position,
  venue: on,
  desk,
  market,
  stop: resting,
  builder,
  run,
  onDone,
  onClose,
}: {
  owner: string;
  position: VenuePosition;
  venue: { id: string; name: string };
  desk: { id: string; name: string };
  market: VenueMarket | undefined;
  stop: PreLiquidationStopView | 'unread' | undefined;
  builder: VenueUp['builder'];
  run: RunAction;
  onDone: () => void;
  onClose: () => void;
}) {
  const { t } = positionsCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const api = useVenueApi();
  const sign = useSignPrepared(owner);
  const connected = useWhenConnected(owner);
  const exitSigner = useExitSigner(owner);
  const [level, setLevel] = useState('');
  const [said, setSaid] = useState<{ tone: 'ok' | 'refused'; text: string } | null>(null);
  const [sending, setSending] = useState(false);
  const press = useRef<{ level: string; id: string } | null>(null);
  const words = { venue: on.name, symbol: deskName(position.symbol), desk: desk.name };
  const bringIntoView = useFocusOn<HTMLHeadingElement>(`${on.id}:${position.symbol}`);
  const ratioNow = marginRatio(position);
  const unapproved = async (signal?: AbortSignal) => {
    if (!builder) return false;
    const read = await api.builderFeeApproval(owner, signal, desk.id);
    return !read.ok || compareDecimal(read.data.value, builder.feeBps) === -1;
  };
  const approval = usePolled(
    async (signal) => ({ ok: true as const, data: await unapproved(signal) }),
    `pre-liquidation-stop-approval:${owner}:${desk.id}`,
    VENUE_POLL_MS,
  );

  const blocked: string | null =
    on.id !== desk.id
      ? t('plsWhy_otherVenue', words)
      : market && !(market.triggerSources ?? []).includes('mark')
        ? t('plsWhy_noMark', words)
        : null;
  const typed = level.trim();
  const at = typed === '' ? null : preLiquidationStop(position, typed, market?.tickSize ?? '0');
  const why = at && !at.ok ? t(`plsWhy_${at.why}`, words) : at?.ok && bpsOf(typed) === null ? t('plsWhy_level') : null;
  const unread = resting === 'unread';
  const stop = resting === 'unread' ? undefined : resting;
  const ready = !blocked && !unread && !stop && at?.ok === true && bpsOf(typed) !== null;

  const requestOn = (levelBps: bigint, typedLevel: string, id: string) => (now: VenuePosition | null) => {
    if (!now || now.side !== position.side) return { why: t('plsGone') };
    const found = preLiquidationStop(now, typedLevel, market?.tickSize ?? '0');
    if (!found.ok) return { why: t(`plsWhy_${found.why}`, words) };
    const chosen = exitSigner();
    if ('refusal' in chosen) return { why: chosen.refusal.message };
    return {
      signer: chosen.signer,
      owner,
      symbol: now.symbol,
      kind: 'stop_loss' as const,
      side: closingSide(now.side),
      quantity: now.size,
      triggerPrice: found.trigger,
      triggerSource: 'mark' as const,
      clientOrderId: idOf(levelBps, id),
    };
  };

  const telling = async (send: () => Promise<{ tone: 'ok' | 'refused'; text: string }>) => {
    setSending(true);
    try {
      setSaid(await send());
    } finally {
      setSending(false);
      onDone();
    }
  };

  const arming = useArmReview({
    owner,
    symbol: position.symbol,
    mark: market?.mark,
    send: ({ request }) => telling(() => set(request)),
  });
  const dropping = useDropReview({
    owner,
    symbol: position.symbol,
    send: ({ protection, terms }) => telling(() => remove(protection, terms)),
  });
  const busy = sending || arming.stage !== 'idle' || dropping.stage !== 'idle';

  function askSet() {
    if (busy || !ready) return;
    setSaid(null);
    if (press.current?.level !== typed) press.current = { level: typed, id: protectionClientId(Date.now(), 0) };
    void arming.open({ where: 'venue', requestOn: requestOn(bpsOf(typed)!, typed, press.current.id) });
  }

  async function set(request: ProtectionRequest): Promise<{ tone: 'ok' | 'refused'; text: string }> {
    if (builder && (await unapproved())) {
      const approved = await run(
        { kind: 'approve_builder_fee', builder: builder.address, maxFeeBps: builder.feeBps },
        { actionKey: keys.builderApproval(owner, builder.address, builder.feeBps, desk.id, draftId()), venueId: desk.id },
      );
      approval.reload();
      const refusedApproval = refusalOf(approved, (r) => outcomeText(v, r));
      if (refusedApproval) return { tone: 'refused', text: refusedApproval.message };
    }
    const created = await connected(() => api.createProtection(request));
    if (!created.ok) return { tone: 'refused', text: created.message };
    if (created.data.restsOn !== 'venue') return { tone: 'refused', text: t('plsWhy_noMark', words) };
    const refused = refusalOf(await signExitOnce(sign, created.data, request), (r) => outcomeText(v, r));
    if (refused) return { tone: 'refused', text: refused.message };
    press.current = null;
    setLevel('');
    return { tone: 'ok', text: t('plsSetDone', { ...words, trigger: request.triggerPrice ?? '—' }) };
  }

  async function remove(protection: ProtectionView, terms: CancelTerms): Promise<{ tone: 'ok' | 'refused'; text: string }> {
    const unknown: ActionResult = { kind: 'unknown', clientOrderId: protection.venueClientOrderId ?? null, nonce: null, cancel: true };
    const answer = await run(
      { kind: 'cancel_order', symbol: position.symbol, clientOrderKey: protection.actionKey! },
      { venueId: on.id, ...terms },
    ).catch(() => unknown);
    const refused = refusalOf(answer, (r) => outcomeText(v, r));
    return refused ? { tone: 'refused', text: refused.message } : { tone: 'ok', text: t('plsRemoved', words) };
  }

  const reviewed = market ?? { symbol: position.symbol, baseAsset: marketName(position.symbol).split('-')[0]!, quoteAsset: '' };
  const problem = arming.shown || dropping.shown ? null : (arming.problem ?? dropping.problem);

  return (
    <section className="lt-stack" aria-label={t('plsTitle', words)} data-testid="pre-liquidation-stop-panel">
      {arming.shown ? (
        <ArmReview
          review={arming}
          shown={arming.shown}
          market={reviewed}
          note={builder && approval.data === true ? t('plsApprove', { ...words, fee: builder.feeBps }) : undefined}
        />
      ) : null}
      {dropping.shown ? <DropReview review={dropping} shown={dropping.shown} market={reviewed} /> : null}
      <h3 ref={bringIntoView} tabIndex={-1}>
        {t('plsTitle', words)}
      </h3>
      <p className="lt-hint">{t('plsLead', words)}</p>
      <dl>
        <dt>{t('plsRatioNow')}</dt>
        <dd className="lt-mono" data-line="ratio">
          {ratioNow === null ? v('Not known') : ratioNow === 'liquidation' ? '—' : `${ratioNow}%`}
        </dd>
        <dt>{t('plsMaintenance', words)}</dt>
        <dd className="lt-mono" data-line="maintenance">
          {position.maintenanceMargin ? <Known value={position.maintenanceMargin} render={(x) => x} /> : v('Not known')}
        </dd>
        <dt>{t('plsMark', words)}</dt>
        <dd className="lt-mono" data-line="mark">
          {position.markPrice}
        </dd>
        <dt>{t('plsLiquidation', words)}</dt>
        <dd className="lt-mono" data-line="liquidation">
          <Known value={position.liquidationPrice} render={(x) => x} />
        </dd>
      </dl>
      <section className="lt-stack" aria-label={t('plsCurrentTitle')} data-testid="pre-liquidation-stop-current">
        <h4>{t('plsCurrentTitle')}</h4>
        {stop ? (
          <p data-status={stop.protection.status}>
            {stop.protection.status === 'triggered'
              ? t('plsTriggered', { ...words, trigger: stop.protection.triggerPrice ?? '—', size: stop.protection.quantity })
              : t('plsArmed', {
                  ...words,
                  level: stop.level,
                  trigger: stop.protection.triggerPrice ?? '—',
                  size: stop.protection.quantity,
                })}
          </p>
        ) : (
          <p role="status">{unread ? t('plsUnread', words) : t('plsNone')}</p>
        )}
      </section>
      {blocked ? (
        <p className="lt-refusal" role="alert">
          {blocked}
        </p>
      ) : stop ? (
        <>
          <p className="lt-hint">{t('plsWhy_replace')}</p>
          <Button
            tone="secondary"
            busy={dropping.stage === 'reading'}
            disabled={busy || !stop.protection.actionKey}
            onClick={() => {
              setSaid(null);
              void dropping.open(stop.protection.id);
            }}
          >
            {t('plsRemove')}
          </Button>
        </>
      ) : (
        <>
          <TextField label={t('plsLevel')} hint={t('plsLevelHint', words)} inputMode="decimal" value={level} onChange={setLevel} />
          {why ? (
            <p className="lt-refusal" role="alert" data-testid="pre-liquidation-stop-why">
              {why}
            </p>
          ) : at?.ok ? (
            <p data-testid="pre-liquidation-stop-would">{t('plsWouldClose', { ...words, size: position.size, trigger: at.trigger })}</p>
          ) : null}
          {builder && approval.data === true ? (
            <p className="lt-hint" data-testid="pre-liquidation-stop-approve">
              {t('plsApprove', { ...words, fee: builder.feeBps })}
            </p>
          ) : null}
          <Button busy={arming.stage === 'reading'} onClick={askSet} disabled={!ready || busy}>
            {t('plsSet')}
          </Button>
        </>
      )}
      {problem !== null || said?.tone === 'refused' ? (
        <p className="lt-refusal" role="alert" data-testid="pre-liquidation-stop-said">
          {problem ?? said?.text}
        </p>
      ) : null}
      {said?.tone === 'ok' ? (
        <p className="lt-hint" role="status" data-testid="pre-liquidation-stop-said">
          {said.text}
        </p>
      ) : null}
      <Button tone="secondary" onClick={onClose}>
        {t('close')}
      </Button>
    </section>
  );
}
