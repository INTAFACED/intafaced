import { useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { Button, Field, Popover, Select } from '@intafaced/ui/lit';
import { useAppProduct } from '@intafaced/ui/product';
import type { ApiClient, ApiResult } from '../../../../shared/api';
import { displayAmount } from '../../../../shared/money';
import { usePreferences } from '../../../../shared/preferences';
import { stamp } from '../../../../shared/time';
import { Failure } from '../../../../shared/ui';
import { useTicker } from '../../../../data';
import type { VenueMarket } from '../../venue-api';
import { useVenueBest, useVenueTape } from '../../venue/live-reads';
import {
  ALERT_CONDITIONS,
  ALERT_SOURCES,
  createPriceAlert,
  isCrossing,
  settleFailure,
  updatePriceAlert,
  type AlertCondition,
  type AlertFrequency,
  type AlertQuota,
  type AlertSource,
  type OwnMarket,
  type OwnMarketsState,
} from '../../../notifications';
import { TAPE_ROWS } from '../desk/VenueMarketData';
import { deskAlertsCopy } from './alerts-copy';
import {
  alreadyThere,
  asCrossing,
  createIntent,
  editOf,
  fieldsOf,
  offerOf,
  triggerToward,
  untilIso,
  type AlertFields,
  type AlertUntil,
} from './alerts-form';
import type { AlertDialogState } from './alerts-open';
import { ownMarkOf, stateOf, watchedBy, type Watched } from './desk-alerts-read';
import { focusOnOpen } from './DeskAlerts';
import { MarketSearch } from './market-search';
import { readRecent } from './markets-logic';
import { CloseKey } from './overlay-parts';
import { isPrice, stepPrice } from './price-step';

const NOTE_NEARLY_FULL = 20;
const PRICE_OF = {
  mark: ['Mark', 'Mark unknown'],
  bid: ['Best bid', 'Best bid unknown'],
  ask: ['Best ask', 'Best ask unknown'],
  last: ['Last trade', 'Last trade unknown'],
} as const satisfies Record<AlertSource, readonly [string, string]>;

export function useMarketWords() {
  const { t } = deskAlertsCopy.useCopy();
  return (watched: Watched): string =>
    watched.kind === 'venue'
      ? watched.symbol
      : watched.kind === 'ours'
        ? t('Own market', { symbol: watched.market.symbol })
        : t(watched.why);
}

function PriceKey({ price, as, use }: { price: string; as: (typeof PRICE_OF)[AlertSource][0]; use: (price: string) => void }) {
  const { t } = deskAlertsCopy.useCopy();
  return (
    <Button tone="bare" className="pda-mark" title={t('Use mark')} data-testid="perps-alert-mark" onClick={() => use(price)}>
      {t(as, { price: displayAmount(price) })}
    </Button>
  );
}

function WatchedHint({ price, source, use }: { price: string | null; source: AlertSource; use: (price: string) => void }) {
  const { t } = deskAlertsCopy.useCopy();
  const [as, unknown] = PRICE_OF[source];
  return price && isPrice(price) ? <PriceKey price={price} as={as} use={use} /> : t(unknown);
}

function BestHint({ symbol, source, use }: { symbol: string; source: 'bid' | 'ask'; use: (price: string) => void }) {
  const best = useVenueBest(symbol).data?.value;
  return <WatchedHint price={best?.[source] ?? null} source={source} use={use} />;
}

function OwnMarkHint({ market, source, use }: { market: OwnMarket; source: AlertSource; use: (mark: string) => void }) {
  const { t } = deskAlertsCopy.useCopy();
  const read = useTicker(market.symbol);
  if (source !== 'mark') return <WatchedHint price={read.status === 'ready' ? read.data[source] : null} source={source} use={use} />;
  const mark = ownMarkOf(read);
  if (mark.kind === 'known') return <PriceKey price={mark.price} as="Mark" use={use} />;
  return t(mark.kind === 'loading' ? 'Mark loading' : mark.kind === 'unread' ? 'Mark unread' : 'Mark unpriced');
}

type Refused = Extract<ApiResult<unknown>, { ok: false }>;

export function AlertRefusal({ failure, symbol, quota }: { failure: Refused; symbol: string; quota: AlertQuota | null }) {
  const { t } = deskAlertsCopy.useCopy();
  const settled = settleFailure(failure);
  const why = settled.kind === 'refused' ? settled.refusal : null;
  const words =
    failure.code === 'alert.venue_market_unlisted'
      ? t('Unlisted', { symbol })
      : failure.code === 'notify.venue_markets_unavailable'
        ? t('Markets unavailable')
        : why === 'quotaReached' && quota?.max != null
          ? t('At the limit', { used: quota.max })
          : why === 'expiryRejected'
            ? t('Until refused')
            : why === 'textRejected'
              ? t('Note braces')
              : why === 'repeatRejected' || why === 'repeatOff'
                ? t('Repeat refused')
                : why === 'notFound'
                  ? t('Gone')
                  : null;
  return words ? (
    <p className="pda-error" role="alert">
      {words}
    </p>
  ) : (
    <Failure result={failure} />
  );
}

const START: AlertFields = { condition: 'greater_than', price: '', frequency: 'once', source: 'mark', until: 'none', note: '' };

export function AlertDialog({
  api,
  userId,
  market,
  perps,
  listing,
  venue,
  own,
  quota,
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
  own: OwnMarketsState;
  quota: AlertQuota | null;
  state: AlertDialogState;
  beside: boolean;
  onClose: () => void;
  onSaved: (words: string) => void;
}) {
  const { t } = deskAlertsCopy.useCopy();
  const { timeZone } = usePreferences();
  const desktop = useAppProduct() === 'desktop';
  const editing = state.mode === 'edit' ? state.alert : null;
  const draft = state.mode === 'create' ? state : null;
  const from = editing ?? draft?.copyOf ?? null;
  const stored = from && (editing || from.market?.kind !== 'venue') ? from : null;
  const [chosen, setSymbol] = useState(draft?.symbol ?? (from?.market?.kind === 'venue' ? from.market.symbol : market.symbol));
  const watched: Watched = stored ? watchedBy(stored, own) : { kind: 'venue', symbol: chosen };
  const symbol = useMarketWords()(watched);
  const listed = (name: string) =>
    name === market.symbol ? market : (perps.find((m) => m.symbol === name) ?? listing.find((m) => m.symbol === name));
  const markOf = (name: string) => {
    const mark = listed(name)?.mark;
    return mark?.known ? mark.value : null;
  };
  const [fields, setFields] = useState<AlertFields>(() => {
    const start = from ? fieldsOf(from) : START;
    return {
      ...start,
      condition: draft?.condition ?? start.condition,
      price: draft?.price ?? (from ? start.price : (markOf(chosen) ?? '')),
    };
  });
  const change = (next: Partial<AlertFields>) => setFields((now) => ({ ...now, ...next }));
  const [triggerPicked, setTriggerPicked] = useState(from !== null || draft?.condition !== undefined);
  const [targetSetByPerson, setTargetSetByPerson] = useState(editing !== null);
  const [invalid, setInvalid] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Refused | null>(null);
  const [searching, setSearching] = useState(false);
  const marketKey = useRef<HTMLButtonElement | null>(null);
  const mark = watched.kind === 'venue' ? markOf(watched.symbol) : null;
  const watchesLast = desktop && fields.source === 'last';
  const lastTrade =
    useVenueTape(chosen, TAPE_ROWS, watched.kind === 'venue' && (mark === null || watchesLast)).data?.value[0]?.price ?? null;
  const wanted = triggerPicked ? fields.condition : triggerToward(fields.price, mark ?? lastTrade, fields.condition);
  const repeats = fields.frequency === 'every_crossing';
  const now: AlertFields = { ...fields, condition: repeats ? asCrossing(wanted) : wanted };
  const offer = offerOf(quota);
  const kept = from && fieldsOf(from).until === 'kept' ? (from.expiresAt ?? null) : null;
  const untils: readonly AlertUntil[] = kept ? ['kept', ...(offer.until.length ? offer.until : (['none'] as const))] : offer.until;
  const changePrice = (next: string) => {
    setTargetSetByPerson(true);
    change({ price: next });
    setInvalid(false);
  };
  const targetMark = (next: string) => {
    changePrice(next);
    setTargetSetByPerson(false);
  };
  const chooseMarket = (next: string) => {
    setSymbol(next);
    if (!targetSetByPerson) change({ price: markOf(next) ?? '' });
  };
  const tick =
    (watched.kind === 'ours' ? watched.market.tickSize : watched.kind === 'venue' ? listed(watched.symbol)?.tickSize : null) ?? null;

  async function save() {
    if (busy) return;
    if (!isPrice(now.price)) return setInvalid(true);
    setInvalid(false);
    setFailure(null);
    setBusy(true);
    const expiresAt = untilIso(now.until, kept, quota?.limits?.expiryDays ?? null, Date.now());
    const result = editing
      ? await updatePriceAlert(api, editing.id, editOf(editing, now, expiresAt), userId)
      : await createPriceAlert(
          api,
          createIntent(now, stored ? { marketId: stored.marketId } : { marketId: chosen, venue: true }, expiresAt, draft?.copyOf ?? null),
          userId,
        );
    setBusy(false);
    if (!result.ok) return setFailure(result);
    onSaved(beside ? t('Saved') : t('Saved on', { symbol, rule: t(now.condition), price: displayAmount(now.price.trim()) }));
  }

  const priceWatched = (
    <Select
      label={t('Price watched')}
      value={now.source}
      options={ALERT_SOURCES.map((value) => ({ value, label: t(`watch ${value}`) }))}
      onChange={(value) => change({ source: value as AlertSource })}
    />
  );
  const shownSource = desktop ? now.source : 'mark';
  const hint =
    watched.kind === 'ours' ? (
      <OwnMarkHint market={watched.market} source={shownSource} use={targetMark} />
    ) : watched.kind === 'venue' && (shownSource === 'bid' || shownSource === 'ask') ? (
      <BestHint symbol={watched.symbol} source={shownSource} use={targetMark} />
    ) : shownSource === 'last' ? (
      <WatchedHint price={lastTrade} source="last" use={targetMark} />
    ) : mark ? (
      <PriceKey price={mark} as="Mark" use={targetMark} />
    ) : lastTrade && !desktop ? (
      <PriceKey price={lastTrade} as="Last trade" use={targetMark} />
    ) : (
      t('Mark unknown')
    );
  const steps = tick
    ? (desktop ? ([-1, 1] as const) : ([1, -1] as const)).map((way) => (
        <Button
          key={way}
          tone="quiet"
          size="sm"
          aria-label={t(way > 0 ? 'Increase target price' : 'Decrease target price')}
          onClick={() => changePrice(stepPrice(now.price, tick, way))}
        >
          {way > 0 ? '+' : '−'}
        </Button>
      ))
    : null;
  const title = t(editing ? 'Edit price alert' : 'Add price alert');
  const left = offer.noteLength === null ? null : offer.noteLength - now.note.length;
  const turnsOn = editing !== null && ['fired', 'ended'].includes(stateOf(editing) ?? '');
  return (
    <section
      className="lo-panel lo-alert-modal"
      data-beside={beside || undefined}
      role="dialog"
      aria-label={title}
      data-testid="perps-alert-dialog"
      ref={focusOnOpen}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' || event.target !== event.currentTarget) return;
        event.preventDefault();
        void save();
      }}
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
        {stored ? (
          <Field label={t('Market')} className="pda-typed" value={symbol} readOnly />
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
        {desktop ? priceWatched : null}
        <Select
          label={t('Trigger')}
          value={now.condition}
          options={ALERT_CONDITIONS.filter((value) => !repeats || isCrossing(value)).map((value) => ({ value, label: t(value) }))}
          onChange={(value) => {
            setTriggerPicked(true);
            change({ condition: value as AlertCondition });
          }}
        />
        <Field
          label={t('Target price')}
          className="pda-price"
          inputMode="decimal"
          autoComplete="off"
          value={now.price}
          onChange={(event) => changePrice(event.target.value)}
          hint={hint}
          error={invalid ? t('Price invalid') : undefined}
          after={
            steps ? (
              <span className="pda-steps" data-lit-keys={desktop ? 'stepper' : 'step'}>
                {steps}
              </span>
            ) : undefined
          }
        />
        {offer.repeats || repeats ? (
          <Select
            label={t('Repeat')}
            value={now.frequency}
            options={(['once', 'every_crossing'] as const).map((value) => ({ value, label: t(`repeat ${value}`) }))}
            onChange={(value) => change({ frequency: value as AlertFrequency, condition: wanted })}
          />
        ) : null}
        {untils.length > 0 ? (
          <Select
            label={t('Until')}
            value={now.until}
            options={untils.map((value) => ({
              value,
              label: value === 'kept' ? t('Until when', { when: stamp(kept ?? '', timeZone) }) : t(`until ${value}`),
            }))}
            onChange={(value) => change({ until: value as AlertUntil })}
          />
        ) : null}
        {desktop ? null : priceWatched}
        {offer.noteLength !== null || now.note !== '' ? (
          <Field
            label={t('Note')}
            className="pda-typed"
            autoComplete="off"
            placeholder={t('Note place')}
            maxLength={offer.noteLength ?? undefined}
            value={now.note}
            onChange={(event) => change({ note: event.target.value })}
            hint={left !== null && left <= NOTE_NEARLY_FULL ? t('Note left', { count: Math.max(0, left) }) : undefined}
          />
        ) : null}
        <p className="lo-alert-note" data-testid="perps-alert-outcome">
          {turnsOn ? `${t('Saving turns on')} ` : ''}
          {t(alreadyThere(now, mark) ? 'Fires at once' : repeats ? 'Fires each crossing' : 'Fires once')}
        </p>
        {failure ? <AlertRefusal failure={failure} symbol={symbol} quota={quota} /> : null}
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
