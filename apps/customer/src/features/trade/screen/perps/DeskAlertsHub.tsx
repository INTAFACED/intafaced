import { useCallback, useState } from 'react';
import { Volume2 } from 'lucide-react';
import { Button, Select, useToastIfAny } from '@intafaced/ui/lit';
import { useAppProduct } from '@intafaced/ui/product';
import type { ApiClient, ApiResult } from '../../../../shared/api';
import type { Resource } from '../../../../shared/resource';
import { displayAmount } from '../../../../shared/money';
import { useWhenSet } from '../../../../shared/outside';
import { ALERT_SOUND_NAMES, savePreferences, usePreferences, type AlertSound } from '../../../../shared/preferences';
import { clockTime, dayHeading, dayIn, stampLanguage } from '../../../../shared/time';
import { ALERT_SOUNDS, playTone } from '../../../../shared/tone';
import { Failure } from '../../../../shared/ui';
import type { VenueMarket } from '../../venue-api';
import {
  deletePriceAlert,
  setPriceAlertActive,
  useOwnMarkets,
  type AlertList,
  type AlertQuota,
  type OwnMarketsState,
  type PriceAlert,
} from '../../../notifications';
import { isOff } from '../../../notifications';
import { tabKeys } from '../../../../shared/tab-keys';
import { deskAlertsCopy } from './alerts-copy';
import { keepSavedNotice, type AlertDialogState } from './alerts-open';
import { markAlertsSeen } from './alerts-seen';
import {
  firingsOf,
  listedAlerts,
  needsOwnMarkets,
  useAlertQuota,
  useAlertWays,
  useDeskAlerts,
  useDeskTriggers,
  watchedBy,
  type Firing,
  type Watched,
} from './desk-alerts-read';
import { focusOnOpen, HubHead } from './DeskAlerts';
import { AlertDialog, AlertRefusal, useMarketWords } from './DeskAlertsForm';
import { DeskAlertRow } from './DeskAlertRow';
import type { Leaving } from './leaving';
import { OverlayIcon } from './overlay-parts';

export default function SignedIn({
  api,
  userId,
  market,
  perps,
  listing,
  venue,
  panel,
  leave,
  dialog,
  setDialog,
  closeDialog,
  hub,
}: {
  api: ApiClient;
  userId: string;
  market: VenueMarket;
  perps: readonly VenueMarket[];
  listing: readonly VenueMarket[];
  venue: string;
  panel: boolean;
  leave: Leaving;
  dialog: AlertDialogState | null;
  setDialog: (next: AlertDialogState | null) => void;
  closeDialog: () => void;
  hub: React.RefObject<HTMLElement | null>;
}) {
  const list = useDeskAlerts(api, userId);
  const resource: ListResource = list.failure
    ? { status: 'failed', failure: list.failure }
    : list.data
      ? { status: 'ready', data: list.data }
      : { status: 'loading' };
  const [notice, setNotice] = useState<string | null>(null);
  const toast = useToastIfAny();
  const triggers = useDeskTriggers(api, userId);
  const own = useOwnMarkets(needsOwnMarkets(list.data?.items, triggers.data?.items));
  const quota = useAlertQuota(api, userId);
  useWhenSet(panel && !leave.leaving ? list.data : null, (read) => markAlertsSeen(read.items));
  const reload = () => {
    list.reload();
    quota.reload();
  };
  const [tab, setTab] = useState<HubTab | null>(null);
  if (tab === null && list.data && (triggers.data || triggers.failure)) {
    setTab(firingsOf(list.data.items, triggers.data, own).length > 0 ? 'activity' : 'manage');
  }
  const { leaving, ref: going } = leave;
  const hubRef = useCallback(
    (el: HTMLElement | null) => {
      hub.current = el;
      if (leaving) going(el);
      else focusOnOpen(el);
    },
    [hub, leaving, going],
  );
  return (
    <>
      {dialog ? (
        <AlertDialog
          key={
            dialog.mode === 'edit'
              ? dialog.alert.id
              : `create:${dialog.symbol ?? market.symbol}:${dialog.price ?? ''}:${dialog.copyOf?.id ?? ''}`
          }
          api={api}
          userId={userId}
          market={market}
          perps={perps}
          listing={listing}
          venue={venue}
          own={own}
          quota={quota.data}
          state={dialog}
          beside={panel}
          onClose={closeDialog}
          onSaved={(words) => {
            closeDialog();
            if (panel) setNotice(words);
            else if (toast) {
              const saved = toast.add({ title: words });
              keepSavedNotice(() => toast.close(saved));
            }
            setTab('manage');
            reload();
          }}
        />
      ) : null}
      {panel ? (
        <AlertsPanel
          hubRef={hubRef}
          marks={leave.marks}
          api={api}
          userId={userId}
          listing={listing}
          list={resource}
          reload={reload}
          quota={quota.data}
          triggers={triggers}
          own={own}
          tab={tab}
          setTab={setTab}
          notice={notice}
          setNotice={setNotice}
          add={() => setDialog({ mode: 'create' })}
          edit={(alert) => setDialog({ mode: 'edit', alert })}
          copy={(alert) => setDialog({ mode: 'create', copyOf: alert })}
        />
      ) : null}
    </>
  );
}

type ListResource = Resource<AlertList>;
type HubTab = 'activity' | 'manage';
const HUB_TABS: readonly HubTab[] = ['activity', 'manage'];

function AlertsPanel({
  hubRef,
  marks,
  api,
  userId,
  listing,
  list,
  reload,
  quota,
  triggers,
  own,
  tab,
  setTab,
  notice,
  setNotice,
  add,
  edit,
  copy,
}: {
  hubRef: (el: HTMLElement | null) => void;
  marks: Leaving['marks'];
  api: ApiClient;
  userId: string;
  listing: readonly VenueMarket[];
  list: ListResource;
  reload: () => void;
  quota: AlertQuota | null;
  triggers: ReturnType<typeof useDeskTriggers>;
  own: OwnMarketsState;
  tab: HubTab | null;
  setTab: (next: HubTab) => void;
  notice: string | null;
  setNotice: (words: string | null) => void;
  add: () => void;
  edit: (alert: PriceAlert) => void;
  copy: (alert: PriceAlert) => void;
}) {
  const { t } = deskAlertsCopy.useCopy();
  const wordsOf = useMarketWords();
  const desktop = useAppProduct() === 'desktop';
  const [working, setWorking] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ result: Extract<ApiResult<unknown>, { ok: false }>; symbol: string } | null>(null);
  const { timeZone } = usePreferences();
  const rows = list.status === 'ready' ? listedAlerts(list.data.items) : [];
  const on = rows.filter(({ state }) => state === 'waiting').length;
  const fired = list.status === 'ready' ? firingsOf(list.data.items, triggers.data, own) : [];
  const unread = triggers.failure && !isOff(triggers.failure) ? triggers.failure : null;
  const nothing = rows.length === 0 && fired.length === 0 && !unread;
  async function work<T>(row: PriceAlert, ask: () => Promise<ApiResult<T>>, said: (data: T) => string) {
    setWorking(row.id);
    setFailure(null);
    setNotice(null);
    const result = await ask();
    setWorking(null);
    if (!result.ok) return setFailure({ result, symbol: wordsOf(watchedBy(row, own)) });
    setNotice(said(result.data));
    reload();
  }
  const remove = (row: PriceAlert) =>
    work(
      row,
      () => deletePriceAlert(api, row.id),
      ({ deleted }) => {
        if (!deleted) triggers.reload();
        return t(deleted ? 'Deleted' : 'Already gone');
      },
    );
  const turn = (row: PriceAlert, next: boolean) =>
    work(
      row,
      () => setPriceAlertActive(api, row.id, next, userId),
      ({ alert }) =>
        alert.status !== 'active'
          ? t(alert.status === 'stopped' ? 'Now paused' : 'Until refused')
          : row.status === 'fired'
            ? t('On again', { price: displayAmount(alert.targetPrice) })
            : t('Now on'),
    );
  const unlisted = (watched: Watched) =>
    watched.kind === 'nameless'
      ? watched.why === 'Market gone'
      : watched.kind === 'venue' && listing.length > 0 && !listing.some((one) => one.symbol === watched.symbol);
  const canFire = list.status === 'ready' ? list.data.evaluation : null;
  return (
    <section
      className="lo-panel lo-menu lo-alerts"
      role="dialog"
      aria-label={t('Alerts')}
      data-testid="perps-alerts"
      ref={hubRef}
      {...marks}
      tabIndex={-1}
    >
      <HubHead add={list.status === 'ready' ? add : undefined} on={list.status === 'ready' ? on : undefined} />
      {notice ? (
        <p className="pda-notice" role="status">
          {notice}
        </p>
      ) : null}
      {failure ? (
        <div className="pda-refused">
          <AlertRefusal failure={failure.result} symbol={failure.symbol} quota={quota} />
        </div>
      ) : null}
      {canFire && !canFire.canFire && canFire.code ? (
        <p className="pda-notice" role="status" data-testid="perps-alerts-cannot-fire">
          {t('Cannot fire', { why: t(canFire.code) })}
        </p>
      ) : null}
      {list.status === 'ready' && tab && !nothing ? (
        <div className="lo-tabs" role="tablist" aria-label={t('Alert tabs')} onKeyDown={tabKeys(HUB_TABS, tab, setTab)}>
          {HUB_TABS.map((one) => (
            <Button
              key={one}
              tone="bare"
              className="lo-tab"
              role="tab"
              aria-selected={one === tab}
              tabIndex={one === tab ? 0 : -1}
              data-testid={`perps-alerts-tab-${one}`}
              onClick={() => setTab(one)}
            >
              {t(one)}
            </Button>
          ))}
        </div>
      ) : null}
      {list.status === 'loading' || (list.status === 'ready' && !tab) ? (
        <p className="lo-alerts-empty" role="status" aria-busy="true">
          {t('Loading')}
        </p>
      ) : list.status === 'failed' ? (
        <div className="pda-body">
          <Failure result={list.failure} retry={reload} />
        </div>
      ) : tab === 'activity' && !nothing ? (
        <>
          {unread ? (
            <div className="pda-body">
              <Failure result={unread} retry={triggers.reload} />
            </div>
          ) : null}
          {fired.length > 0 ? (
            <div className="pda-list" role="group" aria-label={t('Activity list')}>
              {byDay(fired, timeZone).map((day) => (
                <section key={day.day} className="pda-day" aria-label={day.heading} data-testid="perps-alert-day">
                  <h3 className="pda-day-head">{day.heading}</h3>
                  <ul className="pda-day-rows">
                    {day.rows.map((one) => (
                      <li key={one.key} className="pda-row" data-testid="perps-alert-fired">
                        <span className="pda-row-market">{wordsOf(one.watched)}</span>
                        <span className="pda-row-rule">
                          {t(`fired ${one.condition}`)} <span className="lt-num">{displayAmount(one.targetPrice)}</span>{' '}
                          <span className="pda-row-mark">
                            {one.firedPrice ? t(`Fired at ${one.firedPrice.of}`, { price: one.firedPrice.price }) : t('Fired at unknown')}
                          </span>
                        </span>
                        <time className="pda-row-time" dateTime={one.firedAt}>
                          {clockTime(Date.parse(one.firedAt), timeZone)}
                        </time>
                        {one.note || one.sentBy.length > 0 ? (
                          <span className="pda-row-more">
                            {one.note ? <q className="pda-row-words">{one.note}</q> : null}
                            {one.sentBy.length > 0 ? (
                              <span className="pda-row-note" data-testid="perps-alert-sent">
                                {t('Sent to', { ways: listOf(one.sentBy.map((way) => t(`way ${way}`))) })}
                              </span>
                            ) : null}
                          </span>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          ) : unread ? null : (
            <p className="lo-alerts-empty">
              {triggers.data ? t('None fired lately', { count: triggers.data.retentionDays }) : t('None fired')}
            </p>
          )}
          {triggers.data ? (
            <p className="pda-notice" data-testid="perps-alerts-kept">
              {t('Kept', { count: triggers.data.retentionDays })}
            </p>
          ) : null}
        </>
      ) : rows.length === 0 ? (
        <div className="lo-alerts-empty">
          <OverlayIcon name="bell" className="lo-alert-bell" />
          <p>{t('Empty')}</p>
          <Button tone="bare" className="lo-btn" onClick={add} data-testid="perps-alerts-add">
            {t('Add alert')}
          </Button>
        </div>
      ) : (
        <ul className="pda-list" aria-label={t('Alert list')}>
          {rows.map((listed) => {
            const { row } = listed;
            const watched = watchedBy(row, own);
            return (
              <DeskAlertRow
                key={row.id}
                listed={listed}
                watched={watched}
                symbol={wordsOf(watched)}
                unlisted={unlisted(watched)}
                firedPrice={fired.find((one) => one.alertId === row.id)?.firedPrice ?? null}
                busy={working === row.id}
                turn={(next) => void turn(row, next)}
                edit={() => edit(row)}
                copy={() => copy(row)}
                remove={() => void remove(row)}
              />
            );
          })}
        </ul>
      )}
      {desktop ? <Arrival api={api} userId={userId} /> : null}
    </section>
  );
}

const listOf = (words: readonly string[]): string => new Intl.ListFormat(stampLanguage()).format(words);

function Arrival({ api, userId }: { api: ApiClient; userId: string }) {
  const { t } = deskAlertsCopy.useCopy();
  const { alertSound } = usePreferences();
  const ways = useAlertWays(api, userId).data;
  const play = (sound: AlertSound) => void playTone(ALERT_SOUNDS[sound]);
  return (
    <footer className="pda-arrival" data-testid="perps-alerts-arrival">
      <span className="pda-sound">
        <Select
          label={t('Sound')}
          layout="row"
          value={alertSound}
          options={ALERT_SOUND_NAMES.map((value) => ({ value, label: t(`sound ${value}`) }))}
          onChange={(value) => {
            const next = value as AlertSound;
            savePreferences({ alertSound: next });
            play(next);
          }}
        />
        <Button
          tone="quiet"
          size="sm"
          aria-label={t('Play sound')}
          title={t('Play sound')}
          disabled={alertSound === 'off'}
          onClick={() => play(alertSound)}
        >
          <Volume2 aria-hidden="true" />
        </Button>
      </span>
      {ways ? (
        <p className="pda-ways" data-testid="perps-alerts-ways">
          {ways.length > 0 ? t('Ways on', { ways: listOf(ways.map((way) => t(`way ${way}`))) }) : t('Ways off')}{' '}
          <a href="/notifications?view=settings">{t('Ways change')}</a>
        </p>
      ) : null}
    </footer>
  );
}

function byDay(fired: readonly Firing[], zone: ReturnType<typeof usePreferences>['timeZone']) {
  const days: { day: string; heading: string; rows: Firing[] }[] = [];
  for (const one of fired) {
    const day = dayIn(one.firedAt, zone);
    const last = days[days.length - 1];
    if (last?.day === day) last.rows.push(one);
    else days.push({ day, heading: dayHeading(one.firedAt, zone), rows: [one] });
  }
  return days;
}
