import { useRef, useState } from 'react';
import { Button } from '@intafaced/ui/lit';
import { TextField } from '@intafaced/ui/lit/templates';
import { usePolled } from '../../protocol';
import { useFocusOn } from '../../../shared/focus-on';
import { closingSide, protectionClientId } from '../screen/futures/venue-protect-logic';
import { refusalOf, useExitSigner, useSignPrepared } from '../screen/futures/VenueProtect';
import { compareDecimal } from '../../../data/decimal';
import { draftId, keys, type ProtectionView, type VenueMarket, type VenuePosition, type VenueUp } from '../venue-api';
import { VENUE_POLL_MS } from '../venue/poll';
import { outcomeText, useVenueApi, useWhenConnected, type RunAction } from '../venue/VenueKit';
import { venueCopy } from '../venue/venue-copy';
import { Known } from '../venue/volt/VoltVenue';
import { marginRatio, preLiquidationStop } from './positions-math';
import { positionsCopy } from './positions-copy';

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
  const busy = useRef(false);
  const press = useRef<{ level: string; id: string } | null>(null);
  const words = { venue: on.name, symbol: position.symbol, desk: desk.name };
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

  async function set() {
    if (busy.current || !ready || !at?.ok) return;
    setSaid(null);
    if (!press.current || press.current.level !== typed) press.current = { level: typed, id: protectionClientId(Date.now(), 0) };
    busy.current = true;
    try {
      if (builder && (await unapproved())) {
        const approved = await run(
          { kind: 'approve_builder_fee', builder: builder.address, maxFeeBps: builder.feeBps },
          { actionKey: keys.builderApproval(owner, builder.address, builder.feeBps, desk.id, draftId()), venueId: desk.id },
        );
        approval.reload();
        const refusedApproval = refusalOf(approved, (r) => outcomeText(v, r));
        if (refusedApproval) return setSaid({ tone: 'refused', text: refusedApproval.message });
      }
      const chosen = exitSigner();
      if ('refusal' in chosen) return setSaid({ tone: 'refused', text: chosen.refusal.message });
      const clientOrderId = idOf(bpsOf(typed)!, press.current.id);
      const created = await connected(() =>
        api.createProtection({
          signer: chosen.signer,
          owner,
          symbol: position.symbol,
          kind: 'stop_loss',
          side: closingSide(position.side),
          quantity: position.size,
          triggerPrice: at.trigger,
          triggerSource: 'mark',
          clientOrderId,
        }),
      );
      if (!created.ok) return setSaid({ tone: 'refused', text: created.message });
      if (created.data.restsOn !== 'venue') return setSaid({ tone: 'refused', text: t('plsWhy_noMark', words) });
      const answer = await sign(created.data);
      const refused = refusalOf(answer, (r) => outcomeText(v, r));
      if (refused) return setSaid({ tone: 'refused', text: refused.message });
      press.current = null;
      setLevel('');
      setSaid({ tone: 'ok', text: t('plsSetDone', { ...words, trigger: at.trigger }) });
    } finally {
      busy.current = false;
      onDone();
    }
  }

  async function remove() {
    if (busy.current || !stop?.protection.actionKey) return;
    setSaid(null);
    busy.current = true;
    try {
      const answer = await run(
        { kind: 'cancel_order', symbol: position.symbol, clientOrderKey: stop.protection.actionKey },
        { venueId: on.id, removesStop: true },
      );
      const refused = refusalOf(answer, (r) => outcomeText(v, r));
      setSaid(refused ? { tone: 'refused', text: refused.message } : { tone: 'ok', text: t('plsRemoved', words) });
    } finally {
      busy.current = false;
      onDone();
    }
  }

  return (
    <section className="lt-stack" aria-label={t('plsTitle', words)} data-testid="pre-liquidation-stop-panel">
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
          <Button tone="secondary" onClick={() => void remove()}>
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
          <Button onClick={() => void set()} disabled={!ready}>
            {t('plsSet')}
          </Button>
        </>
      )}
      {said?.tone === 'refused' ? (
        <p className="lt-refusal" role="alert" data-testid="pre-liquidation-stop-said">
          {said.text}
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
