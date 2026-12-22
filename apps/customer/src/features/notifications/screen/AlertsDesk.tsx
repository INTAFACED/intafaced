import { type ReactNode } from 'react';
import { Pane, Stats, Workspace } from '@intafaced/ui/app';
import '@intafaced/ui/app/rooms/learn.css';
import { dec, ratio, str, sub } from '../../../data/decimal';
import { fmtPct, fmtPrice } from '../../../data/format';
import { useTickers } from '../../../data/hooks';
import { alertsCopy } from './alerts-copy';
import { notifyCopy } from './copy';
import { NotifyTabs } from './NotificationsDesk';
import type { PriceAlert } from './notify-api';
import { StateTag } from './parts';
import type { AlertMarket, AlertsState } from './use-alerts';
import type { QuotaState } from './use-quota';
import type { TriggersState } from './use-triggers';

const DAY_MS = 86_400_000;

type Cells = {
  nameLines: (alert: PriceAlert, name: string, kind: string | null) => ReactNode;
  conditionLines: (alert: PriceAlert, market: AlertMarket | undefined) => ReactNode;
  datesLine: (alert: PriceAlert) => ReactNode;
  controls: (alert: PriceAlert, name: string) => ReactNode;
  asks: (alert: PriceAlert, market: AlertMarket | undefined) => ReactNode;
};

export function AlertsDesk({
  head,
  side,
  list,
  boundary,
  log,
  alerts,
  quota,
  triggers,
}: {
  head: { intro: string; deskLink: ReactNode; quotaLine: ReactNode; evaluationLine: ReactNode };
  side: ReactNode;
  list: ReactNode;
  boundary: ReactNode;
  log: ReactNode;
  alerts: AlertsState;
  quota: QuotaState;
  triggers: TriggersState;
}) {
  const copy = alertsCopy.useCopy();
  const { t } = notifyCopy.useCopy();
  const now = Date.now();
  const items = alerts.status === 'ready' ? alerts.items : null;
  const count = (keep: (alert: PriceAlert) => boolean) => (items ? items.filter(keep).length : '—');
  const fired = triggers.status === 'ready' ? triggers.page.items.filter((row) => now - Date.parse(row.firedAt) < DAY_MS).length : null;
  const max = quota.status === 'ready' ? quota.quota.max : null;
  return (
    <div data-testid="if-notify" data-room="notifications" data-system="app" className="app-shell app-scope ln-room">
      <Workspace
        testId="alerts-ws"
        label={copy.t('title')}
        sideLabel={copy.t('newTitle')}
        side={<div className="ln-alert-side">{side}</div>}
      >
        <Pane level={1} title={copy.t('title')} sub={head.intro} tools={head.deskLink}>
          <Stats
            label={t('Alert figures')}
            items={[
              {
                key: 'active',
                label: t('Alerts active'),
                value: count((alert) => alert.status === 'active'),
                sub: quota.status === 'ready' ? (max === null ? t('No cap set') : t('Of cap', { max })) : t('Cap unknown'),
              },
              { key: 'paused', label: t('Alerts paused'), value: count((alert) => alert.status === 'stopped') },
              {
                key: 'fired',
                label: t('Fired, 24 h'),
                value: fired ?? '—',
                sub: triggers.status === 'off' ? t('Log off') : triggers.status === 'failed' ? t('Log unread') : undefined,
              },
              {
                key: 'kept',
                label: t('Triggers kept'),
                value: triggers.status === 'ready' ? triggers.page.items.length : '—',
                sub: triggers.status === 'ready' ? t('Kept days', { days: triggers.page.retentionDays }) : undefined,
              },
              { key: 'done', label: t('Alerts ended'), value: count((alert) => alert.status !== 'active' && alert.status !== 'stopped') },
            ]}
          />
        </Pane>
        <NotifyTabs current="alerts" />
        <div className="ln-notes">
          {head.quotaLine}
          {head.evaluationLine}
        </div>
        <div className="ln-alert-list">{list}</div>
        <div className="ln-alert-log">
          {boundary}
          {log}
        </div>
      </Workspace>
    </div>
  );
}

function Distance({ alert, last, market }: { alert: PriceAlert; last: string | null; market: AlertMarket | undefined }) {
  const { t } = notifyCopy.useCopy();
  const live = alert.kind === 'price' && (alert.status === 'active' || alert.status === 'stopped');
  const target = dec(alert.targetPrice);
  const now = dec(last);
  if (!live)
    return (
      <span className="ln-dist" data-near="none">
        {t('Not watching')}
      </span>
    );
  if (target === null || now === null || now === 0n || !market) return <span className="ln-dist">{t('Price unknown')}</span>;
  const gap = sub(target, now);
  const share = ratio(gap, now);
  if (share === null) return <span className="ln-dist">{t('Price unknown')}</span>;
  const up = gap > 0n;
  const percent = share < 0n ? -share : share;
  const near = percent <= (dec('0.02') ?? 0n);
  return (
    <span className="ln-dist" data-near={near || undefined}>
      <span className="ln-sr">{t(up ? 'Rise needed' : 'Fall needed')}</span>
      <b>
        <span aria-hidden="true">{up ? '▲ ' : '▼ '}</span>
        {fmtPct(str(share))}
      </b>
      <small>{fmtPrice(str(gap), market.tickSize)}</small>
    </span>
  );
}

export function DeskRows({
  alerts,
  markets,
  kindOf,
  cells,
  status,
}: {
  alerts: readonly PriceAlert[];
  markets: (id: string) => AlertMarket | undefined;
  kindOf: (alert: PriceAlert) => string | null;
  cells: Cells;
  status: (alert: PriceAlert) => string;
}) {
  const copy = alertsCopy.useCopy();
  const { t } = notifyCopy.useCopy();
  const tickers = useTickers();
  const heads = [t('Alert'), t('When it fires'), t('Last price'), t('Distance to trigger'), t('State'), t('Dates')];
  return (
    <div className="ln-alerts">
      <div className="ln-alerts-head" aria-hidden="true">
        {heads.map((word) => (
          <span key={word}>{word}</span>
        ))}
        <span />
      </div>
      <ul className="ln-alerts-rows" data-testid="alerts-list">
        {alerts.map((alert) => {
          const market = markets(alert.marketId);
          const name = market?.label ?? copy.t('unlistedMarket');
          const ticker = market && tickers.status === 'ready' ? tickers.data[market.symbol] : undefined;
          const last = ticker?.last ?? null;
          return (
            <li key={alert.id} data-testid="alert-row" data-status={alert.status}>
              <span className="ln-c-name">{cells.nameLines(alert, name, kindOf(alert))}</span>
              <span className="ln-c-cond">{cells.conditionLines(alert, market)}</span>
              <span className="ln-c-last app-num">
                <span className="ln-sr">{heads[2]}: </span>
                {last && market
                  ? `${fmtPrice(last, market.tickSize)} ${market.quote}`
                  : tickers.status === 'loading'
                    ? '…'
                    : t('Price unknown')}
              </span>
              <span className="ln-c-dist app-num">
                <Distance alert={alert} last={last} market={market} />
              </span>
              <span className="ln-c-state">
                <StateTag ok={alert.status === 'active'} data-testid="alert-status">
                  {status(alert)}
                </StateTag>
              </span>
              <span className="ln-c-dates">{cells.datesLine(alert)}</span>
              <span className="ln-c-act">{cells.controls(alert, name)}</span>
              <div className="ln-c-ask">{cells.asks(alert, market)}</div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
