import { useCallback, useRef, useState } from 'react';
import { Pencil, Search, Trash2 } from 'lucide-react';
import { Button, ButtonLink, Field, Popover, PortalContainer, Select } from '@intafaced/ui/lit';
import type { ApiClient, ApiResult } from '../../../shared/api';
import type { Resource } from '../../../shared/resource';
import { usePreferences } from '../../../shared/preferences';
import { clockTime, dayHeading, dayIn } from '../../../shared/time';
import { Failure } from '../../../shared/ui';
import { useSession } from '../../../features/session/session';
import type { VenueMarket } from '../../../features/trade/venue-api';
import {
  ALERT_CONDITIONS,
  createPriceAlert,
  deletePriceAlert,
  directionOfCondition,
  updatePriceAlert,
  type AlertCondition,
  type AlertList,
  type PriceAlert,
} from '../../notifications/notify-api';
import { isOff } from '../../notifications/use-triggers';
import { alertSymbolOf as symbolOf, isOpenPriceAlert } from '../../charts/alerts/chart-alerts';
import { tabKeys } from '../../../shared/tab-keys';
import { deskAlertsCopy } from './alerts-copy';
import { conditionOf, firingsOf, useDeskAlerts, useDeskTriggers, type Firing } from './desk-alerts-read';
import { MarketSearch } from './market-search';
import { readRecent } from './markets-logic';
import { CloseKey, OverlayIcon } from './overlay-parts';
import { useLeaving, type Leaving } from './leaving';
import { usePopover } from './popover';
import { isPrice, stepPrice } from './price-step';
import './alerts.css';

/**
 * What the alert dialog is doing: adding an alert (on the market of the chart that opened it, else the desk's, unless the
 * person names another) or editing one.
 */
export type AlertDialogState = { mode: 'create'; symbol?: string; price?: string } | { mode: 'edit'; alert: PriceAlert };

/**
 * The perp desk's alerts: the panel the top bar's bell opens (the alerts that fired, the person's open ones, their empty state and Add alert)
 * and the alert dialog beside it (market, trigger, target price, Cancel and Save), which the chart's alert key opens too.
 * Both are drawn inside the desk, so they keep its palette; every call goes through `notify-api.ts`. An alert made here
 * names the venue's market by its symbol.
 */
export function DeskAlerts({
  market,
  perps,
  listing,
  venue,
  panel,
  closePanel,
  dialog,
  setDialog,
  bell,
}: {
  market: VenueMarket;
  /** The venue's listed perps, so an alert named on another of them shows that market's mark and tick. */
  perps: readonly VenueMarket[];
  /** Every market the venue lists, spot included: the alert's market is chosen from these, with the desk's market search. */
  listing: readonly VenueMarket[];
  /** The venue's name, as the market search says it. */
  venue: string;
  panel: boolean;
  closePanel: () => void;
  dialog: AlertDialogState | null;
  setDialog: (next: AlertDialogState | null) => void;
  /** The top bar's key the panel hangs from. */
  bell?: React.RefObject<HTMLButtonElement | null>;
}) {
  const { api, userId } = useSession();
  const hub = useRef<HTMLElement | null>(null);
  const closeDialog = () => {
    setDialog(null);
    hub.current?.focus({ preventScroll: true });
  };
  const { id, key } = usePopover(panel || dialog !== null, dialog ? closeDialog : closePanel, '[data-testid="perps-alerts-bell"]');
  const leave = useLeaving(panel || null);
  const layer = useRef<HTMLDivElement | null>(null);
  if (!leave.shown && !dialog) return null;
  return (
    <div
      id={id}
      className="pda"
      data-testid="perps-alerts-layer"
      ref={(el) => {
        layer.current = el;
        key.current = bell?.current ?? null;
        hangFrom(el, key.current);
      }}
    >
      {userId ? (
        <PortalContainer container={layer}>
          <SignedIn
            api={api}
            userId={userId}
            market={market}
            perps={perps}
            listing={listing}
            venue={venue}
            panel={leave.shown !== null}
            leave={leave}
            dialog={dialog}
            setDialog={setDialog}
            closeDialog={closeDialog}
            hub={hub}
          />
        </PortalContainer>
      ) : (
        <SignedOut leave={leave} />
      )}
    </div>
  );
}

function SignedOut({ leave }: { leave: Leaving }) {
  const { t } = deskAlertsCopy.useCopy();
  const here = typeof location === 'undefined' ? '/trade/perps' : location.pathname + location.search;
  return (
    <section
      className="lo-panel lo-menu lo-alerts"
      role="dialog"
      aria-label={t('Alerts')}
      data-testid="perps-alerts"
      ref={leave.leaving ? leave.ref : focusOnOpen}
      {...leave.marks}
      tabIndex={-1}
    >
      <HubHead />
      <div className="lo-alerts-empty">
        <OverlayIcon name="bell" className="lo-alert-bell" />
        <p>{t('Signed out')}</p>
        <ButtonLink size="sm" href={`/login?redirect=${encodeURIComponent(here)}`}>
          {t('Sign in')}
        </ButtonLink>
      </div>
    </section>
  );
}

function SignedIn({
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
  /** The panel's way out: while it leaves it stays drawn, inert, until its motion has played. */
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
  const triggers = useDeskTriggers(api, userId);
  const [tab, setTab] = useState<HubTab | null>(null);
  if (tab === null && list.data && (triggers.data || triggers.failure)) {
    setTab(firingsOf(list.data.items, triggers.data?.items ?? []).length > 0 ? 'activity' : 'manage');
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
          key={dialog.mode === 'edit' ? dialog.alert.id : `create:${dialog.symbol ?? market.symbol}:${dialog.price ?? ''}`}
          api={api}
          userId={userId}
          market={market}
          perps={perps}
          listing={listing}
          venue={venue}
          state={dialog}
          beside={panel}
          onClose={closeDialog}
          onSaved={(words) => {
            closeDialog();
            setNotice(words);
            setTab('manage');
            list.reload();
          }}
        />
      ) : null}
      {panel ? (
        <AlertsPanel
          hubRef={hubRef}
          marks={leave.marks}
          api={api}
          list={resource}
          reload={list.reload}
          triggers={triggers}
          tab={tab}
          setTab={setTab}
          notice={notice}
          setNotice={setNotice}
          add={() => setDialog({ mode: 'create' })}
          edit={(alert) => setDialog({ mode: 'edit', alert })}
        />
      ) : null}
    </>
  );
}

type ListResource = Resource<AlertList>;
type HubTab = 'activity' | 'manage';
const HUB_TABS: readonly HubTab[] = ['activity', 'manage'];

function HubHead({ add }: { add?: () => void }) {
  const { t } = deskAlertsCopy.useCopy();
  return (
    <header className="lo-alerts-head">
      <h2 className="lo-alerts-title">{t('Alerts')}</h2>
      {add ? (
        <Button tone="bare" className="lo-alerts-new" onClick={add} data-testid="perps-alerts-new">
          <OverlayIcon name="plus" className="lo-plus-tiny" />
          {t('Add new')}
        </Button>
      ) : null}
    </header>
  );
}

/**
 * The bell's panel, newest first: Activity, each alert that fired; Manage, the person's open and paused price alerts, each
 * with Edit and Delete.
 */
function AlertsPanel({
  hubRef,
  marks,
  api,
  list,
  reload,
  triggers,
  tab,
  setTab,
  notice,
  setNotice,
  add,
  edit,
}: {
  hubRef: (el: HTMLElement | null) => void;
  marks: Leaving['marks'];
  api: ApiClient;
  list: ListResource;
  reload: () => void;
  triggers: ReturnType<typeof useDeskTriggers>;
  /** Null until both lists are read; then what fired, else the open alerts, and no later read moves it. */
  tab: HubTab | null;
  setTab: (next: HubTab) => void;
  notice: string | null;
  setNotice: (words: string | null) => void;
  add: () => void;
  edit: (alert: PriceAlert) => void;
}) {
  const { t } = deskAlertsCopy.useCopy();
  const [deleting, setDeleting] = useState<string | null>(null);
  const [failure, setFailure] = useState<Extract<ApiResult<unknown>, { ok: false }> | null>(null);
  const { timeZone } = usePreferences();
  const rows = list.status === 'ready' ? list.data.items.filter(isOpenPriceAlert) : [];
  const fired = list.status === 'ready' ? firingsOf(list.data.items, triggers.data?.items ?? []) : [];
  const unread = triggers.failure && !isOff(triggers.failure) ? triggers.failure : null;
  const nothing = rows.length === 0 && fired.length === 0 && !unread;
  async function remove(row: PriceAlert) {
    setDeleting(row.id);
    setFailure(null);
    setNotice(null);
    const result = await deletePriceAlert(api, row.id);
    setDeleting(null);
    if (!result.ok) return setFailure(result);
    setNotice(t(result.data.deleted ? 'Deleted' : 'Already gone'));
    reload();
  }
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
      <HubHead add={list.status === 'ready' ? add : undefined} />
      {notice ? (
        <p className="pda-notice" role="status">
          {notice}
        </p>
      ) : null}
      {failure ? <Failure result={failure} /> : null}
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
                        <span className="pda-row-market">{one.symbol}</span>
                        <span className="pda-row-rule">
                          {t(`fired ${one.condition}`)} <span className="lt-num">{one.targetPrice}</span>
                        </span>
                        <time className="pda-row-time" dateTime={one.firedAt}>
                          {clockTime(Date.parse(one.firedAt), timeZone)}
                        </time>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          ) : unread ? null : (
            <p className="lo-alerts-empty">{t('None fired')}</p>
          )}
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
          {rows.map((row) => {
            const symbol = symbolOf(row);
            const condition = conditionOf(row);
            return (
              <li key={row.id} className="pda-row" data-testid="perps-alert-row">
                <span className="pda-row-market">{symbol}</span>
                <span className="pda-row-rule">
                  {t(condition)} <span className="lt-num">{row.targetPrice}</span>
                  {row.status === 'stopped' ? <span className="pda-tag">{t('Paused')}</span> : null}
                </span>
                <span className="pda-row-keys">
                  <Button
                    tone="quiet"
                    size="sm"
                    aria-label={t('Edit alert', { symbol, price: row.targetPrice })}
                    title={t('Edit')}
                    onClick={() => edit(row)}
                  >
                    <Pencil aria-hidden="true" />
                  </Button>
                  <Button
                    tone="quiet"
                    size="sm"
                    aria-label={t('Delete alert', { symbol, price: row.targetPrice })}
                    title={t('Delete')}
                    busy={deleting === row.id}
                    onClick={() => void remove(row)}
                  >
                    <Trash2 aria-hidden="true" />
                  </Button>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** The alert dialog: market, trigger and target price, with Cancel and Save. Editing keeps the alert's market. */
function AlertDialog({
  api,
  userId,
  market,
  perps,
  listing,
  venue,
  state,
  beside,
  onClose,
  onSaved,
}: {
  api: ApiClient;
  userId: string;
  market: VenueMarket;
  perps: readonly VenueMarket[];
  listing: readonly VenueMarket[];
  venue: string;
  state: AlertDialogState;
  beside: boolean;
  onClose: () => void;
  onSaved: (words: string) => void;
}) {
  const { t } = deskAlertsCopy.useCopy();
  const editing = state.mode === 'edit' ? state.alert : null;
  const start = state.mode === 'create' ? (state.symbol ?? market.symbol) : market.symbol;
  const [symbol, setSymbol] = useState(editing ? symbolOf(editing) : start);
  const [condition, setCondition] = useState<AlertCondition>(editing ? conditionOf(editing) : 'greater_than');
  const listed = (name: string) =>
    name === market.symbol ? market : (perps.find((m) => m.symbol === name) ?? listing.find((m) => m.symbol === name));
  const [searching, setSearching] = useState(false);
  const marketKey = useRef<HTMLButtonElement | null>(null);
  const chooseMarket = (next: string) => {
    setSymbol(next);
    if (!targetSetByPerson) setPrice(markOf(next) ?? '');
  };
  const markOf = (name: string) => {
    const mark = listed(name)?.mark;
    return mark?.known ? mark.value : null;
  };
  const [price, setPrice] = useState(
    editing ? editing.targetPrice : ((state.mode === 'create' ? state.price : undefined) ?? markOf(start) ?? ''),
  );
  const [targetSetByPerson, setTargetSetByPerson] = useState(editing !== null);
  const changePrice = (next: string) => {
    setTargetSetByPerson(true);
    setPrice(next);
    setInvalid(false);
  };
  const [invalid, setInvalid] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Extract<ApiResult<unknown>, { ok: false }> | null>(null);
  const mark = markOf(symbol);
  const tick = listed(symbol)?.tickSize ?? null;
  async function save() {
    const target = price.trim();
    if (!isPrice(target)) return setInvalid(true);
    setInvalid(false);
    setFailure(null);
    setBusy(true);
    const result = editing
      ? await updatePriceAlert(api, editing.id, { targetPrice: target, condition }, userId)
      : await createPriceAlert(
          api,
          { marketId: symbol, venue: true, condition, direction: directionOfCondition(condition), targetPrice: target },
          userId,
        );
    setBusy(false);
    if (!result.ok) return setFailure(result);
    onSaved(t('Saved'));
  }
  const title = t(editing ? 'Edit price alert' : 'Add price alert');
  return (
    <section
      className="lo-panel lo-alert-modal"
      data-beside={beside || undefined}
      role="dialog"
      aria-label={title}
      data-testid="perps-alert-dialog"
      ref={focusOnOpen}
      tabIndex={-1}
    >
      <header className="lo-alert-head">
        <h2 className="lo-alert-title">{title}</h2>
        <CloseKey label={t('Close dialog')} onClick={onClose} />
      </header>
      <form
        className="pda-form"
        data-lit-fields="beside"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        {editing ? (
          <Field label={t('Market')} value={symbol} readOnly />
        ) : (
          <Popover open={searching} onOpenChange={setSearching}>
            <div className="pda-market">
              <span className="pda-market-words" aria-hidden="true">
                {t('Market')}
              </span>
              <Button
                ref={marketKey}
                tone="bare"
                className="pda-market-key"
                aria-label={t('Choose market', { symbol })}
                aria-haspopup="dialog"
                aria-expanded={searching}
                data-testid="perps-alert-market"
                onClick={() => setSearching(!searching)}
              >
                <Search aria-hidden="true" />
                <span>{symbol}</span>
              </Button>
            </div>
            {searching ? (
              <MarketSearch
                anchor={marketKey}
                listing={listing}
                kind={null}
                recent={readRecent()}
                venue={venue}
                listName={null}
                adding={false}
                onList={() => false}
                pick={(hit) => {
                  setSearching(false);
                  chooseMarket(hit.symbol);
                  marketKey.current?.focus({ preventScroll: true });
                }}
                add={() => undefined}
                close={() => setSearching(false)}
              />
            ) : null}
          </Popover>
        )}
        <Select
          label={t('Trigger')}
          value={condition}
          options={ALERT_CONDITIONS.map((value) => ({ value, label: t(value) }))}
          onChange={(value) => setCondition(value as AlertCondition)}
        />
        <Field
          label={t('Target price')}
          className="pda-price"
          inputMode="decimal"
          autoComplete="off"
          value={price}
          onChange={(event) => changePrice(event.target.value)}
          hint={
            mark ? (
              <Button
                tone="bare"
                className="pda-mark"
                title={t('Use mark')}
                data-testid="perps-alert-mark"
                onClick={() => {
                  changePrice(mark);
                  setTargetSetByPerson(false);
                }}
              >
                {t('Mark', { price: mark })}
              </Button>
            ) : (
              t('Mark unknown')
            )
          }
          error={invalid ? t('Price invalid') : undefined}
          after={
            tick ? (
              <span className="pda-steps" data-lit-keys="step">
                <Button
                  tone="quiet"
                  size="sm"
                  aria-label={t('Increase target price')}
                  onClick={() => changePrice(stepPrice(price, tick, 1))}
                >
                  +
                </Button>
                <Button
                  tone="quiet"
                  size="sm"
                  aria-label={t('Decrease target price')}
                  onClick={() => changePrice(stepPrice(price, tick, -1))}
                >
                  −
                </Button>
              </span>
            ) : undefined
          }
        />
        <p className="lo-alert-note">{t(editing?.frequency === 'every_crossing' ? 'Fires each crossing' : 'Fires once')}</p>
        {failure ? (
          failure.code === 'alert.venue_market_unlisted' ? (
            <p className="pda-error" role="alert">
              {t('Unlisted', { symbol })}
            </p>
          ) : failure.code === 'notify.venue_markets_unavailable' ? (
            <p className="pda-error" role="alert">
              {t('Markets unavailable')}
            </p>
          ) : (
            <Failure result={failure} />
          )
        ) : null}
        <footer className="lo-alert-foot">
          <Button tone="bare" className="lo-btn lo-alert-cancel" onClick={onClose}>
            {t('Cancel')}
          </Button>
          <Button tone="bare" className="lo-btn lo-alert-save" type="submit" busy={busy} data-testid="perps-alert-save">
            {t('Save alert')}
          </Button>
        </footer>
      </form>
    </section>
  );
}

/** The alerts that fired, under a heading for each day in the person's zone, newest day first; each day keeps its order. */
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

/** A panel takes the focus as it opens, so the keyboard is in it and Escape closes it. */
function focusOnOpen(el: HTMLElement | null) {
  el?.focus({ preventScroll: true });
}

/** The panel hangs from its key: its end edge just past the key's, wherever the bar puts it. */
function hangFrom(layer: HTMLElement | null, key: HTMLElement | null) {
  const room = layer?.offsetParent?.getBoundingClientRect();
  const at = key?.getBoundingClientRect();
  if (!layer || !room || !at) return;
  const end = getComputedStyle(layer).direction === 'rtl' ? at.left - room.left : room.right - at.right;
  layer.style.setProperty('--pda-end', `${Math.max(8, end - 4)}px`);
  layer.style.setProperty('--pda-top', `${at.bottom - room.top + 6}px`);
}
