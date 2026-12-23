import { Bell, BellOff, BellRing, Copy, Hourglass, Pause, Pencil, Play, Trash2 } from 'lucide-react';
import { Button } from '@intafaced/ui/lit';
import { displayAmount } from '../../../../shared/money';
import { useNow } from '../../../../shared/outside';
import { usePreferences } from '../../../../shared/preferences';
import { stamp } from '../../../../shared/time';
import { useTicker } from '../../../../data';
import type { OwnMarket, PriceAlert } from '../../../notifications';
import { deskAlertsCopy } from './alerts-copy';
import { conditionOf, ownMarkOf, unwatchedOf, type AlertState, type FiredPrice, type ListedAlert, type Watched } from './desk-alerts-read';
import { deskName } from '../../venue/desk-name';

const STATE_ICON = { waiting: Bell, paused: BellOff, fired: BellRing, ended: Hourglass } as const satisfies Record<AlertState, typeof Bell>;
const CLOCK_MS = 30_000;

function OwnPriceNote({ market }: { market: OwnMarket }) {
  const { t } = deskAlertsCopy.useCopy();
  const mark = ownMarkOf(useTicker(market.symbol));
  if (mark.kind !== 'unread' && mark.kind !== 'unpriced') return null;
  return (
    <span className="pda-row-note" data-testid="perps-alert-unpriced">
      {t(mark.kind === 'unread' ? 'Price unread' : 'Price unpriced')}
    </span>
  );
}

function CheckNote({ row }: { row: PriceAlert }) {
  const { t } = deskAlertsCopy.useCopy();
  const { timeZone } = usePreferences();
  const missed = unwatchedOf(row, useNow(CLOCK_MS));
  if (!missed) return null;
  return (
    <span className="pda-row-note" data-testid="perps-alert-unwatched">
      {missed.kind === 'late'
        ? t('Check late', { since: stamp(missed.since, timeZone) })
        : t('Check gap', { from: stamp(missed.from, timeZone), to: stamp(missed.to, timeZone) })}
    </span>
  );
}

const canTurnOn = (row: PriceAlert, state: AlertState): boolean =>
  state === 'paused' || (state === 'fired' && !row.wait && (row.expiresAt == null || Date.parse(row.expiresAt) > Date.now()));

export function DeskAlertRow({
  listed: { row, state },
  watched,
  symbol,
  firedPrice,
  busy,
  turn,
  edit,
  copy,
  remove,
}: {
  listed: ListedAlert;
  watched: Watched;
  symbol: string;
  firedPrice: FiredPrice | null;
  busy: boolean;
  turn: (on: boolean) => void;
  edit: () => void;
  copy: () => void;
  remove: () => void;
}) {
  const { t } = deskAlertsCopy.useCopy();
  const { timeZone } = usePreferences();
  const when = (iso: string) => stamp(iso, timeZone);
  const Icon = STATE_ICON[state];
  const price = displayAmount(row.targetPrice);
  const named = { symbol, price };
  const source = row.source ?? 'mark';
  const lastFired = row.lastFiredAt ?? row.firedAt;
  const count = row.fireCount ?? 0;
  const firedWords = !lastFired
    ? null
    : count > 1
      ? t('Fired often', { count, when: when(lastFired) })
      : [
          t('Fired when', { when: when(lastFired) }),
          ...(firedPrice ? [t(`Fired at ${firedPrice.of}`, { price: firedPrice.price })] : []),
        ].join(' ');
  const end = row.expiresAt
    ? t(state === 'ended' ? 'Ended when' : 'Until when', { when: when(row.expiresAt) })
    : state === 'waiting' || state === 'paused'
      ? t('No end')
      : null;
  return (
    <li className="pda-row" data-state={state} data-testid="perps-alert-row">
      <span className="pda-row-market">
        {deskName(symbol)}
        <span className="pda-state" data-testid="perps-alert-state">
          <Icon aria-hidden="true" />
          {t(state)}
        </span>
      </span>
      <span className="pda-row-rule">
        <span>
          {t(conditionOf(row))} <span className="lt-num">{price}</span>
          {row.frequency === 'every_crossing' ? `, ${t('Every crossing')}` : ''}
          {source === 'mark' ? '' : `, ${t(`by ${source}`)}`}
        </span>
        {row.wait ? (
          <q className="pda-row-words" data-testid="perps-alert-wait">
            {row.wait.sentence}
          </q>
        ) : null}
        {row.message ? (
          <q className="pda-row-words" data-testid="perps-alert-note">
            {row.message}
          </q>
        ) : null}
        {firedWords ? (
          <span className="pda-row-note" data-testid="perps-alert-last-fired">
            {firedWords}
          </span>
        ) : null}
        <span className="pda-row-note" data-testid="perps-alert-when">
          {end ? `${end} · ` : ''}
          {t('Changed when', { when: when(row.updatedAt ?? row.createdAt) })}
        </span>
        {row.stopReason === 'burst' ? <span className="pda-row-note">{t('Burst stop')}</span> : null}
        {watched.kind === 'ours' ? <OwnPriceNote market={watched.market} /> : null}
        {row.wait ? null : <CheckNote row={row} />}
      </span>
      <span className="pda-row-keys">
        {state === 'waiting' ? (
          <Button tone="quiet" size="sm" aria-label={t('Pause alert', named)} title={t('Pause')} busy={busy} onClick={() => turn(false)}>
            <Pause aria-hidden="true" />
          </Button>
        ) : canTurnOn(row, state) ? (
          <Button tone="quiet" size="sm" aria-label={t('Resume alert', named)} title={t('Resume')} busy={busy} onClick={() => turn(true)}>
            <Play aria-hidden="true" />
          </Button>
        ) : null}
        {row.wait ? null : (
          <>
            <Button tone="quiet" size="sm" aria-label={t('Edit alert', named)} title={t('Edit')} onClick={edit}>
              <Pencil aria-hidden="true" />
            </Button>
            <Button tone="quiet" size="sm" aria-label={t('Copy alert', named)} title={t('Copy')} onClick={copy}>
              <Copy aria-hidden="true" />
            </Button>
          </>
        )}
        <Button tone="quiet" size="sm" aria-label={t('Delete alert', named)} title={t('Delete')} busy={busy} onClick={remove}>
          <Trash2 aria-hidden="true" />
        </Button>
      </span>
    </li>
  );
}
