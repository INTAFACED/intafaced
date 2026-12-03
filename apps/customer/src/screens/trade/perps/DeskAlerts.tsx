import { useCallback, useRef, useState } from 'react';
import { Bell, Pencil, Plus, Trash2, X } from 'lucide-react';
import { Button, ButtonLink, Field, Select } from '@intafaced/ui/lit';
import type { ApiClient, ApiResult } from '../../../shared/api';
import type { Resource } from '../../../shared/resource';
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
import { alertSymbolOf as symbolOf, isOpenPriceAlert } from '../../charts/alerts/chart-alerts';
import { deskAlertsCopy } from './alerts-copy';
import { useDeskAlerts } from './desk-alerts-read';
import { isPrice, stepPrice } from './price-step';
import './alerts.css';

/**
 * What the alert dialog is doing: adding an alert (on the market of the chart that opened it, else the desk's, unless the
 * person names another) or editing one.
 */
export type AlertDialogState = { mode: 'create'; symbol?: string } | { mode: 'edit'; alert: PriceAlert };

/**
 * The perp desk's alerts: the panel the top bar's bell opens (the person's price alerts, their empty state and Add alert)
 * and the alert dialog beside it (market, trigger, target price, Cancel and Save), which the chart's alert key opens too.
 * Both are drawn inside the desk, so they keep its palette; every call goes through `notify-api.ts`. An alert made here
 * names the venue's market by its symbol.
 */
export function DeskAlerts({
  market,
  perps,
  panel,
  closePanel,
  dialog,
  setDialog,
}: {
  market: VenueMarket;
  /** The venue's listed perps, so an alert named on another of them shows that market's mark and tick. */
  perps: readonly VenueMarket[];
  panel: boolean;
  closePanel: () => void;
  dialog: AlertDialogState | null;
  setDialog: (next: AlertDialogState | null) => void;
}) {
  const { api, userId } = useSession();
  if (!panel && !dialog) return null;
  return (
    <div className="pda" data-testid="perps-alerts-layer">
      {userId ? (
        <SignedIn
          api={api}
          userId={userId}
          market={market}
          perps={perps}
          panel={panel}
          closePanel={closePanel}
          dialog={dialog}
          setDialog={setDialog}
        />
      ) : (
        <SignedOut
          close={() => {
            closePanel();
            setDialog(null);
          }}
        />
      )}
    </div>
  );
}

function SignedOut({ close }: { close: () => void }) {
  const { t } = deskAlertsCopy.useCopy();
  const here = typeof location === 'undefined' ? '/trade/perps' : location.pathname + location.search;
  return (
    <section
      className="pda-hub"
      role="dialog"
      aria-label={t('Alerts')}
      data-testid="perps-alerts"
      ref={focusOnOpen}
      onKeyDown={escape(close)}
      tabIndex={-1}
    >
      <HubHead close={close} />
      <div className="pda-empty">
        <Bell aria-hidden="true" className="pda-bell" />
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
  panel,
  closePanel,
  dialog,
  setDialog,
}: {
  api: ApiClient;
  userId: string;
  market: VenueMarket;
  perps: readonly VenueMarket[];
  panel: boolean;
  closePanel: () => void;
  dialog: AlertDialogState | null;
  setDialog: (next: AlertDialogState | null) => void;
}) {
  const list = useDeskAlerts(api, userId);
  const resource: ListResource = list.failure
    ? { status: 'failed', failure: list.failure }
    : list.data
      ? { status: 'ready', data: list.data }
      : { status: 'loading' };
  const [notice, setNotice] = useState<string | null>(null);
  const hub = useRef<HTMLElement | null>(null);
  const hubRef = useCallback((el: HTMLElement | null) => {
    hub.current = el;
    focusOnOpen(el);
  }, []);
  const closeDialogBackToHub = () => {
    setDialog(null);
    hub.current?.focus({ preventScroll: true });
  };
  return (
    <>
      {dialog ? (
        <AlertDialog
          key={dialog.mode === 'edit' ? dialog.alert.id : `create:${dialog.symbol ?? market.symbol}`}
          api={api}
          userId={userId}
          market={market}
          perps={perps}
          state={dialog}
          beside={panel}
          onClose={closeDialogBackToHub}
          onSaved={(words) => {
            closeDialogBackToHub();
            setNotice(words);
            list.reload();
          }}
        />
      ) : null}
      {panel ? (
        <AlertsPanel
          hubRef={hubRef}
          api={api}
          list={resource}
          reload={list.reload}
          notice={notice}
          setNotice={setNotice}
          close={closePanel}
          add={() => setDialog({ mode: 'create' })}
          edit={(alert) => setDialog({ mode: 'edit', alert })}
        />
      ) : null}
    </>
  );
}

type ListResource = Resource<AlertList>;

function HubHead({ close, add }: { close: () => void; add?: () => void }) {
  const { t } = deskAlertsCopy.useCopy();
  return (
    <header className="pda-hub-head">
      <h2 className="pda-title">{t('Alerts')}</h2>
      {add ? (
        <Button tone="quiet" size="sm" onClick={add} data-testid="perps-alerts-new">
          <Plus aria-hidden="true" />
          {t('Add new')}
        </Button>
      ) : null}
      <Button tone="quiet" size="sm" aria-label={t('Close alerts')} title={t('Close alerts')} onClick={close}>
        <X aria-hidden="true" />
      </Button>
    </header>
  );
}

/** The bell's panel: the person's open and paused price alerts, newest first, each with Edit and Delete. */
function AlertsPanel({
  hubRef,
  api,
  list,
  reload,
  notice,
  setNotice,
  close,
  add,
  edit,
}: {
  hubRef: (el: HTMLElement | null) => void;
  api: ApiClient;
  list: ListResource;
  reload: () => void;
  notice: string | null;
  setNotice: (words: string | null) => void;
  close: () => void;
  add: () => void;
  edit: (alert: PriceAlert) => void;
}) {
  const { t } = deskAlertsCopy.useCopy();
  const [deleting, setDeleting] = useState<string | null>(null);
  const [failure, setFailure] = useState<Extract<ApiResult<unknown>, { ok: false }> | null>(null);
  const rows = list.status === 'ready' ? list.data.items.filter(isOpenPriceAlert) : [];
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
      className="pda-hub"
      role="dialog"
      aria-label={t('Alerts')}
      data-testid="perps-alerts"
      ref={hubRef}
      onKeyDown={escape(close)}
      tabIndex={-1}
    >
      <HubHead close={close} add={list.status === 'ready' ? add : undefined} />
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
      {list.status === 'loading' ? (
        <p className="pda-empty" role="status" aria-busy="true">
          {t('Loading')}
        </p>
      ) : list.status === 'failed' ? (
        <div className="pda-body">
          <Failure result={list.failure} retry={reload} />
        </div>
      ) : rows.length === 0 ? (
        <div className="pda-empty">
          <Bell aria-hidden="true" className="pda-bell" />
          <p>{t('Empty')}</p>
          <Button size="sm" onClick={add} data-testid="perps-alerts-add">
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
  state,
  beside,
  onClose,
  onSaved,
}: {
  api: ApiClient;
  userId: string;
  market: VenueMarket;
  perps: readonly VenueMarket[];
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
  const markOf = (name: string) => {
    const named = name.trim() === market.symbol ? market : perps.find((m) => m.symbol === name.trim());
    return named?.mark.known ? named.mark.value : null;
  };
  const [price, setPrice] = useState(editing ? editing.targetPrice : (markOf(start) ?? ''));
  const [targetSetByPerson, setTargetSetByPerson] = useState(editing !== null);
  const changePrice = (next: string) => {
    setTargetSetByPerson(true);
    setPrice(next);
    if (invalid === 'price') setInvalid(null);
  };
  const [invalid, setInvalid] = useState<'market' | 'price' | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Extract<ApiResult<unknown>, { ok: false }> | null>(null);
  const named = symbol.trim() === market.symbol ? market : perps.find((m) => m.symbol === symbol.trim());
  const mark = markOf(symbol);
  const tick = named?.tickSize ?? null;
  async function save() {
    const name = symbol.trim();
    const target = price.trim();
    if (!name) return setInvalid('market');
    if (!isPrice(target)) return setInvalid('price');
    setInvalid(null);
    setFailure(null);
    setBusy(true);
    const result = editing
      ? await updatePriceAlert(api, editing.id, { targetPrice: target, condition }, userId)
      : await createPriceAlert(
          api,
          { marketId: name, venue: true, condition, direction: directionOfCondition(condition), targetPrice: target },
          userId,
        );
    setBusy(false);
    if (!result.ok) return setFailure(result);
    onSaved(t('Saved'));
  }
  const title = t(editing ? 'Edit price alert' : 'Add price alert');
  return (
    <section
      className="pda-dialog"
      data-beside={beside || undefined}
      role="dialog"
      aria-label={title}
      data-testid="perps-alert-dialog"
      ref={focusOnOpen}
      onKeyDown={escape(onClose)}
      tabIndex={-1}
    >
      <header className="pda-dialog-head">
        <h2 className="pda-title">{title}</h2>
        <Button tone="quiet" size="sm" aria-label={t('Close dialog')} title={t('Close dialog')} onClick={onClose}>
          <X aria-hidden="true" />
        </Button>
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
        <Field
          label={t('Market')}
          value={symbol}
          readOnly={editing !== null}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => {
            const next = event.target.value;
            setSymbol(next);
            if (!targetSetByPerson) setPrice(markOf(next) ?? '');
            if (invalid === 'market') setInvalid(null);
          }}
          error={invalid === 'market' ? t('Market required', { symbol: market.symbol }) : undefined}
        />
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
          hint={mark ? t('Mark', { price: mark }) : t('Mark unknown')}
          error={invalid === 'price' ? t('Price invalid') : undefined}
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
        <p className="pda-note">{t(editing?.frequency === 'every_crossing' ? 'Fires each crossing' : 'Fires once')}</p>
        {failure ? (
          failure.code === 'alert.venue_market_unlisted' ? (
            <p className="pda-error" role="alert">
              {t('Unlisted', { symbol: symbol.trim() })}
            </p>
          ) : failure.code === 'notify.venue_markets_unavailable' ? (
            <p className="pda-error" role="alert">
              {t('Markets unavailable')}
            </p>
          ) : (
            <Failure result={failure} />
          )
        ) : null}
        <footer className="pda-foot">
          <Button onClick={onClose}>{t('Cancel')}</Button>
          <Button tone="primary" type="submit" busy={busy} data-testid="perps-alert-save">
            {t('Save alert')}
          </Button>
        </footer>
      </form>
    </section>
  );
}

/** The market a stored alert names: the venue's symbol, or one of ours by its id. */
/** A stored alert's condition; one stored before conditions existed is the level its direction names. */
const conditionOf = (row: PriceAlert): AlertCondition => row.condition ?? (row.direction === 'below' ? 'less_than' : 'greater_than');

/** A panel takes the focus as it opens, so the keyboard is in it and Escape closes it. */
function focusOnOpen(el: HTMLElement | null) {
  el?.focus({ preventScroll: true });
}
const escape = (close: () => void) => (event: React.KeyboardEvent) => {
  if (event.key !== 'Escape') return;
  event.stopPropagation();
  close();
};
