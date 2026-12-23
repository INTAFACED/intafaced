import { useState, type ReactNode } from 'react';
import { Choice, ChooseField, Fail, Key, Note, Pairs, Pane, Skel, Stats, StatusWord, TextField, Workspace } from '@intafaced/ui/app';
import '@intafaced/ui/app/rooms/learn.css';
import { num, useMarketCatalogue, openSpot, type Loadable, type TickerRow } from '../../../data';
import { dec, ratio, str, sub } from '../../../data/decimal';
import { NO_FIGURE } from '../../../shared/money';
import { useTimeout } from '../../../shared/outside';
import { usePreferences } from '../../../shared/preferences';
import { RefusalReference } from '../../../shared/refusal-reference';
import { stamp } from '../../../shared/time';
import { channelBlock, listWords, webhookProblem } from './AlertDelivery';
import { alertsCopy } from './alerts-copy';
import { ACTIVE, CANCEL, CONDITION_KEY, KIND, REFUSAL, STATUS, UNSURE, type AlertsDeskModel } from './alerts-desk-model';
import {
  canEdit,
  editDiff,
  editStart,
  expiryProblem,
  priceProblem,
  SOURCE_KEY,
  type AlertSort,
  type AlertStatusFilter,
} from './alerts-model';
import { notifyCopy } from './copy';
import { Elsewhere, NotifyTabs } from './NotificationsDesk';
import {
  ALERT_CONDITIONS,
  ALERT_SOURCES,
  type AlertChannel,
  type AlertCondition,
  type AlertTrigger,
  type Delivery,
  type PriceAlert,
  type WebhookCause,
} from './notify-api';
import { sortDeliveries } from './prefs';
import type { AlertMarket } from './use-alerts';

const DAY_MS = 86_400_000;
const PENDING_REFRESH_MS = 2_000;
const STATUSES = ['active', 'stopped', 'fired', 'expired', 'cancelled'] as const;
const SORTS = [
  ['newest', 'sortNewest'],
  ['oldest', 'sortOldest'],
  ['price', 'sortPrice'],
] as const;
const CAUSE_KEY = {
  ok: 'causeOk',
  redirect: 'causeRedirect',
  refused: 'causeRefused',
  unavailable: 'causeUnavailable',
  gateway_timeout: 'causeGatewayTimeout',
  timeout: 'causeTimeout',
  unreachable: 'causeUnreachable',
  private_address: 'causePrivate',
} as const satisfies Record<WebhookCause, string>;

type Copy = ReturnType<typeof alertsCopy.useCopy>;
type Prices = Loadable<Record<string, TickerRow>>;

const flat = (symbol: string) => symbol.replace(/[^a-z0-9]/gi, '').toUpperCase();

function priceOf(prices: Prices, market: AlertMarket | undefined): string | null {
  if (!market || prices.status !== 'ready') return null;
  const row = prices.data[market.symbol] ?? Object.values(prices.data).find((r) => flat(r.symbol) === flat(market.symbol));
  return row?.last ?? null;
}

const DESK_SOURCE = { ...SOURCE_KEY, mark: 'sourceMid' } as const;
const conditionOf = (alert: PriceAlert): AlertCondition => alert.condition ?? (alert.direction === 'below' ? 'less_than' : 'greater_than');

function OffLine({ code, sentence, role }: { code: 'vendor.email' | 'vendor.push'; sentence: string; role?: 'note' }) {
  return (
    <p className="service-off ln-quiet" data-not-connected={code} role={role}>
      {sentence} <span className="ln-code">{code}</span>
    </p>
  );
}

export function AlertsDesk({ m, watch, follow }: { m: AlertsDeskModel; watch: ReactNode; follow: ReactNode }) {
  const copy = alertsCopy.useCopy();
  const { t } = notifyCopy.useCopy();
  const { tickers } = openSpot(useMarketCatalogue());
  const now = Date.now();
  const items = m.state.status === 'ready' ? m.state.items : null;
  const count = (keep: (alert: PriceAlert) => boolean) => (items ? items.filter(keep).length : NO_FIGURE);
  const fired = m.triggers.status === 'ready' ? m.triggers.page.items.filter((row) => now - Date.parse(row.firedAt) < DAY_MS).length : null;
  const quota = m.quota.status === 'ready' ? m.quota.quota : null;
  return (
    <div data-testid="if-notify" data-room="notifications" data-system="app" className="app-shell app-scope ln-room">
      <Workspace
        testId="alerts-ws"
        label={copy.t('title')}
        sideLabel={copy.t('newTitle')}
        side={
          <div className="ln-alert-side">
            <Notices m={m} />
            {m.review ? <Review m={m} /> : <NewAlert m={m} prices={tickers} />}
            {watch}
            {follow}
          </div>
        }
      >
        <Pane
          level={1}
          title={copy.t('title')}
          sub={copy.t('intro')}
          tools={
            m.futuresDesk ? (
              <a className="ln-link" href="/trade/futures?open=alerts" data-testid="alerts-desk">
                {copy.t('deskAlerts')}
              </a>
            ) : null
          }
        >
          <Stats
            label={t('Alert figures')}
            items={[
              {
                key: 'active',
                label: t('Alerts active'),
                value: count((alert) => alert.status === 'active'),
                sub: quota ? (quota.max === null ? t('No cap set') : t('Of cap', { max: quota.max })) : t('Cap unknown'),
              },
              { key: 'paused', label: t('Alerts paused'), value: count((alert) => alert.status === 'stopped') },
              {
                key: 'fired',
                label: t('Fired, 24 h'),
                value: fired ?? NO_FIGURE,
                sub: m.triggers.status === 'off' ? t('Log off') : m.triggers.status === 'failed' ? t('Log unread') : undefined,
              },
              {
                key: 'kept',
                label: t('Triggers kept'),
                value: m.triggers.status === 'ready' ? m.triggers.page.items.length : NO_FIGURE,
                sub: m.triggers.status === 'ready' ? t('Kept days', { days: m.triggers.page.retentionDays }) : undefined,
              },
              { key: 'done', label: t('Alerts ended'), value: count((alert) => alert.status !== 'active' && alert.status !== 'stopped') },
            ]}
          />
        </Pane>
        <NotifyTabs current="alerts" />
        <div className="ln-notes">
          {quota ? (
            <p role="note" data-testid="alerts-quota">
              {quota.max === null
                ? copy.t('quotaOff')
                : copy.t(m.quotaFull ? 'quotaFull' : 'quotaUsed', { used: String(quota.used), max: String(quota.max) })}
              {quota.burst
                ? ` ${copy.t('burstRule', { max: String(quota.burst.maxTriggers), minutes: String(quota.burst.windowMinutes) })}`
                : null}
            </p>
          ) : (
            <p role="note">{t(m.quota.status === 'failed' ? 'Cap unknown' : 'Cap reading')}</p>
          )}
          {m.evaluation ? (
            <p role="note" data-testid="alerts-evaluation">
              {copy.t(m.evaluation.note)}
            </p>
          ) : null}
        </div>
        <YourAlerts m={m} prices={tickers} />
        <TriggerHistory m={m} />
        <Elsewhere current="alerts" />
      </Workspace>
    </div>
  );
}

function Notices({ m }: { m: AlertsDeskModel }) {
  const copy = alertsCopy.useCopy();
  const { notice, unsure } = m;
  const said =
    notice?.kind === 'saved'
      ? copy.t(notice.found ? 'savedFound' : 'saved')
      : notice?.kind === 'cancelled'
        ? copy.t(CANCEL[notice.words])
        : notice?.kind === 'active'
          ? copy.t(ACTIVE[notice.words])
          : notice?.kind === 'watchlistSaved'
            ? copy.t('watchSaved')
            : notice?.kind === 'edited'
              ? copy.t('editedDone')
              : notice?.kind === 'deleted'
                ? copy.t(notice.gone ? 'deleteGone' : 'deletedDone')
                : null;
  return (
    <div aria-live="polite" data-testid="alerts-notices" className="ln-alert-notices">
      {said !== null ? (
        <p role="status" className="ln-said">
          {said}
        </p>
      ) : notice?.kind === 'changeUnsure' ? (
        <div role="status" className="ln-unsure">
          <strong>{copy.t(UNSURE[notice.what][0])}</strong>
          <p>{copy.t(UNSURE[notice.what][1])}</p>
        </div>
      ) : notice?.kind === 'refused' ? (
        <p role="alert" className="ln-refused">
          {copy.t(REFUSAL[notice.refusal])}
        </p>
      ) : notice?.kind === 'cancelUnsure' ? (
        <div role="status" className="ln-unsure">
          <strong>{copy.t('cancelUnsureTitle')}</strong>
          <p>{copy.t('cancelUnsureBody')}</p>
        </div>
      ) : null}
      {unsure ? (
        <div role="status" data-testid="alerts-unsure" className="ln-unsure">
          <strong>{copy.t('unsureTitle')}</strong>
          <p>{copy.t('unsureBody')}</p>
          {unsure.phase === 'checking' ? <p>{copy.t('unsureChecking')}</p> : null}
          {unsure.phase === 'absent' ? <p>{copy.t('unsureAbsent')}</p> : null}
          {unsure.phase === 'checkFailed' ? <p>{copy.t('unsureCheckFailed')}</p> : null}
          <div className="ln-actions">
            {unsure.phase === 'checkFailed' ? (
              <Key variant="line" onPress={m.act.checkAgain}>
                {copy.t('unsureCheckAgain')}
              </Key>
            ) : null}
            {unsure.phase === 'absent' ? (
              <>
                <Key variant="line" onPress={m.act.saveAgain}>
                  {copy.t('unsureSaveAgain')}
                </Key>
                <Key variant="quiet" onPress={m.act.dismissUnsure}>
                  {copy.t('unsureDismiss')}
                </Key>
              </>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Quote({ market, prices }: { market: AlertMarket; prices: Prices }) {
  const copy = alertsCopy.useCopy();
  const row =
    prices.status === 'ready'
      ? (prices.data[market.symbol] ?? Object.values(prices.data).find((r) => flat(r.symbol) === flat(market.symbol)))
      : undefined;
  if (!row)
    return (
      <p className="ln-quiet" role="status" data-testid="alerts-quote" data-state={prices.status === 'ready' ? 'empty' : prices.status}>
        {copy.t(
          prices.status === 'loading'
            ? 'quoteLoading'
            : prices.status === 'empty' || prices.status === 'ready'
              ? 'quoteEmpty'
              : 'quoteFailed',
        )}
      </p>
    );
  return (
    <div data-testid="alerts-quote" data-state="ready" aria-live="polite">
      <Pairs
        items={[
          { key: 'last', label: copy.t('quoteLast'), value: num.marketPrice(market, row.last) },
          { key: 'bid', label: copy.t('quoteBid'), value: num.marketPrice(market, row.bid) },
          { key: 'ask', label: copy.t('quoteAsk'), value: num.marketPrice(market, row.ask) },
        ]}
      />
    </div>
  );
}

function NewAlert({ m, prices }: { m: AlertsDeskModel; prices: Prices }) {
  const copy = alertsCopy.useCopy();
  const f = m.form;
  const words = (value: AlertCondition) => copy.t(CONDITION_KEY[value]);
  const crossing = f.condition === 'crossing' || f.condition === 'crossing_up' || f.condition === 'crossing_down';
  return (
    <Pane title={copy.t('newTitle')}>
      <form
        noValidate
        className="ln-alert-form"
        aria-label={copy.t('newTitle')}
        data-testid="alerts-form"
        onSubmit={(event) => {
          event.preventDefault();
          m.act.toReview();
        }}
      >
        <ChooseField
          chevron
          label={copy.t('marketLabel')}
          value={f.marketId}
          disabled={f.blockedReason !== null}
          onChange={f.setMarketId}
          options={[
            { value: '', label: copy.t('marketPlaceholder') },
            ...m.tradable.map((market) => ({ value: market.id, label: market.label })),
          ]}
        />
        <ChooseField
          chevron
          label={copy.t('kindLabel')}
          value={f.alertKind}
          disabled={f.blockedReason !== null}
          onChange={(value) => f.setAlertKind(value === 'indicator' ? 'indicator' : 'price')}
          options={[
            { value: 'price', label: copy.t('kindPrice') },
            { value: 'indicator', label: copy.t('kindIndicator') },
          ]}
        />
        {f.alertKind === 'indicator' ? (
          <p className="ln-quiet" role="status" data-testid="alerts-kind-refused">
            {copy.t('kindIndicatorRefused')}
          </p>
        ) : null}
        <ChooseField
          chevron
          label={copy.t('conditionLabel')}
          value={f.condition}
          disabled={f.locked}
          onChange={(value) => f.setCondition(ALERT_CONDITIONS.find((c) => c === value) ?? 'greater_than')}
          options={ALERT_CONDITIONS.map((value) => ({ value, label: words(value) }))}
        />
        <ChooseField
          chevron
          label={copy.t('sourceLabel')}
          hint={f.source === 'mark' ? copy.t('sourceMidHint') : undefined}
          value={f.source}
          disabled={f.locked}
          onChange={(value) => f.setSource(ALERT_SOURCES.find((s) => s === value) ?? 'mark')}
          options={ALERT_SOURCES.map((value) => ({ value, label: copy.t(DESK_SOURCE[value]) }))}
        />
        {crossing ? (
          <div data-testid="alerts-repeat">
            <Choice checked={f.repeat} disabled={f.locked} onChange={f.setRepeat}>
              {copy.t('repeatLabel')}
            </Choice>
          </div>
        ) : null}
        <TextField
          label={f.selected ? copy.t('priceLabel', { quote: f.selected.quote }) : copy.t('priceLabelNoMarket')}
          inputMode="decimal"
          autoComplete="off"
          maxLength={64}
          value={f.price}
          disabled={f.locked}
          bad={f.problem !== null}
          aria-invalid={f.problem !== null}
          hint={f.problem === 'empty' ? copy.t('priceEmpty') : f.problem === 'invalid' ? copy.t('priceInvalid') : copy.t('priceHint')}
          onChange={(event) => f.setPrice(event.target.value)}
        />
        {f.selected ? <Quote key={f.selected.id} market={f.selected} prices={prices} /> : null}
        {f.extras.map((extra, index) => (
          <div className="ln-extra" key={index} data-testid="alerts-extra">
            <ChooseField
              chevron
              label={copy.t('extraLabel')}
              value={extra.condition}
              disabled={f.locked}
              onChange={(value) =>
                f.setExtras(
                  f.extras.map((row, i) =>
                    i === index ? { ...row, condition: value === 'less_than' ? 'less_than' : 'greater_than' } : row,
                  ),
                )
              }
              options={[
                { value: 'greater_than', label: words('greater_than') },
                { value: 'less_than', label: words('less_than') },
              ]}
            />
            <TextField
              label={copy.t('extraPriceLabel')}
              inputMode="decimal"
              autoComplete="off"
              maxLength={64}
              value={extra.price}
              disabled={f.locked}
              bad={f.touched && priceProblem(extra.price) !== null}
              aria-invalid={f.touched && priceProblem(extra.price) !== null}
              hint={f.touched && priceProblem(extra.price) !== null ? copy.t('priceInvalid') : undefined}
              onChange={(event) => f.setExtras(f.extras.map((row, i) => (i === index ? { ...row, price: event.target.value } : row)))}
            />
            <Key variant="quiet" disabled={f.locked} onPress={() => f.setExtras(f.extras.filter((_, i) => i !== index))}>
              {copy.t('extraRemove')}
            </Key>
          </div>
        ))}
        <div className="ln-actions">
          <Key
            variant="line"
            disabled={f.locked || f.atCap}
            onPress={() => f.setExtras([...f.extras, { condition: 'less_than', price: '' }])}
          >
            {copy.t('extraAdd')}
          </Key>
        </div>
        {f.capNote !== null ? (
          <p className="ln-quiet" data-testid="alerts-extra-cap" data-cap={f.capState}>
            {copy.t(f.capNote)}
          </p>
        ) : f.atCap && f.maxConditions !== null ? (
          <p className="ln-quiet" data-testid="alerts-extra-cap">
            {copy.t('extraCap', { max: String(f.maxConditions) })}
          </p>
        ) : null}
        <TextField
          label={copy.t('nameLabel')}
          autoComplete="off"
          value={f.name}
          disabled={f.locked}
          hint={copy.t('nameHint')}
          onChange={(event) => f.setName(event.target.value)}
        />
        <TextField
          label={copy.t('messageLabel')}
          autoComplete="off"
          value={f.message}
          disabled={f.locked}
          hint={copy.t('messageHint', { market: '{market}', price: '{price}', condition: '{condition}', time: '{time}' })}
          onChange={(event) => f.setMessage(event.target.value)}
        />
        <TextField
          label={copy.t('expiresLabel')}
          type="datetime-local"
          value={f.expires}
          disabled={f.locked}
          bad={expiryProblem(f.expires) !== null}
          aria-invalid={expiryProblem(f.expires) !== null}
          hint={expiryProblem(f.expires) ? copy.t('expiresInvalid') : copy.t('expiresHint')}
          onChange={(event) => f.setExpires(event.target.value)}
        />
        <Delivery m={m} />
        <div className="ln-actions">
          <Key variant="lime" type="submit" disabled={f.blockedReason !== null || f.alertKind !== 'price'}>
            {copy.t('review')}
          </Key>
        </div>
        {f.blockedReason ? (
          <p className="ln-quiet" data-testid="alerts-reason">
            {copy.t(f.blockedReason)}
          </p>
        ) : null}
      </form>
    </Pane>
  );
}

function Delivery({ m }: { m: AlertsDeskModel }) {
  const copy = alertsCopy.useCopy();
  const { delivery: value, setDelivery: onChange, deliveryFacts: facts, locked } = m.form;
  const policy = facts.policy;
  const webhookOff = policy.status !== 'ready' || policy.value.ports === null;
  const problem = webhookProblem(value.webhookUrl);
  const note = (channel: AlertChannel) => {
    const block = channelBlock(facts.channels, channel);
    if (block === 'off')
      return (
        <OffLine
          code={channel === 'email' ? 'vendor.email' : 'vendor.push'}
          sentence={copy.t(channel === 'email' ? 'deliveryEmailOff' : 'deliveryPushOff')}
          role="note"
        />
      );
    if (block === 'disabled' || block === 'unknown')
      return (
        <p className="ln-quiet" role="note">
          {copy.t(block === 'disabled' ? 'deliveryChannelDisabled' : 'deliveryChannelUnknown')}
        </p>
      );
    return <p className="ln-quiet">{copy.t('deliveryAddressNote')}</p>;
  };
  return (
    <fieldset className="ln-delivery-set" data-testid="alerts-delivery" disabled={locked}>
      <legend>{copy.t('deliveryLegend')}</legend>
      <Choice checked disabled onChange={() => undefined}>
        {copy.t('deliveryInApp')}
      </Choice>
      <div data-testid="alerts-delivery-email">
        <Choice checked={value.email} onChange={(email) => onChange({ ...value, email })}>
          {copy.t('deliveryEmail')}
        </Choice>
      </div>
      {value.email ? <div data-testid="alerts-delivery-email-note">{note('email')}</div> : null}
      <div data-testid="alerts-delivery-push">
        <Choice checked={value.push} onChange={(push) => onChange({ ...value, push })}>
          {copy.t('deliveryPush')}
        </Choice>
      </div>
      {value.push ? <div data-testid="alerts-delivery-push-note">{note('push')}</div> : null}
      <TextField
        label={copy.t('webhookLabel')}
        type="url"
        inputMode="url"
        autoComplete="off"
        maxLength={2048}
        value={value.webhookUrl}
        disabled={locked || webhookOff}
        bad={problem !== null}
        aria-invalid={problem !== null}
        hint={problem ? copy.t('webhookInvalid') : copy.t('webhookHint')}
        onChange={(event) => onChange({ ...value, webhookUrl: event.target.value })}
      />
      <p className="ln-quiet" data-testid="alerts-webhook-policy">
        {policy.status === 'loading'
          ? copy.t('webhookPolicyLoading')
          : policy.status === 'failed'
            ? copy.t('webhookPolicyFailed')
            : policy.value.ports === null
              ? copy.t('webhookOff')
              : policy.value.retrySeconds === null
                ? copy.t('webhookPolicyNoRetry', { ports: listWords(policy.value.ports) })
                : copy.t('webhookPolicy', { ports: listWords(policy.value.ports), delays: listWords(policy.value.retrySeconds) })}
      </p>
    </fieldset>
  );
}

function Review({ m }: { m: AlertsDeskModel }) {
  const copy = alertsCopy.useCopy();
  const { timeZone } = usePreferences();
  const review = m.review;
  if (!review) return null;
  const { intent } = review;
  const market = m.marketOf(intent.marketId);
  const quote = market?.quote ?? '';
  const words = (value: AlertCondition) => copy.t(CONDITION_KEY[value]);
  const blocked = m.busy !== null || (m.evaluation !== null && !m.evaluation.canFire && !m.ack);
  return (
    <Pane title={copy.t('reviewTitle')}>
      <section className="ln-alert-review" aria-label={copy.t('reviewTitle')} data-testid="alerts-review">
        <Pairs
          items={[
            { key: 'market', label: copy.t('reviewMarket'), value: market?.label ?? copy.t('unlistedMarket') },
            {
              key: 'when',
              label: copy.t('reviewWhen'),
              value: words(intent.condition ?? (intent.direction === 'below' ? 'less_than' : 'greater_than')),
            },
            ...(intent.extras ?? []).map((extra, index) => ({
              key: `extra-${index}`,
              label: copy.t('reviewExtra'),
              value: `${words(extra.condition)} ${extra.targetPrice} ${quote}`,
            })),
            { key: 'source', label: copy.t('reviewSource'), value: copy.t(DESK_SOURCE[intent.source ?? 'mark']) },
            {
              key: 'repeat',
              label: copy.t('reviewRepeat'),
              value: copy.t(intent.frequency === 'every_crossing' ? 'repeatEvery' : 'repeatOnce'),
            },
            {
              key: 'delivery',
              label: copy.t('reviewDelivery'),
              value: (
                <span data-testid="alerts-review-delivery">
                  {[
                    copy.t('deliveryInApp'),
                    ...(intent.channels ?? []).map((c) => copy.t(c === 'email' ? 'deliveryEmail' : 'deliveryPush')),
                  ].join(', ')}
                </span>
              ),
            },
            ...(intent.webhookUrl
              ? [
                  {
                    key: 'webhook',
                    label: copy.t('reviewWebhook'),
                    value: (
                      <span lang="zxx" className="ln-code" data-testid="alerts-review-webhook">
                        {intent.webhookUrl}
                      </span>
                    ),
                  },
                ]
              : []),
            ...(intent.name ? [{ key: 'name', label: copy.t('reviewName'), value: intent.name }] : []),
            ...(intent.message ? [{ key: 'message', label: copy.t('reviewMessage'), value: intent.message }] : []),
            ...(intent.expiresAt ? [{ key: 'expires', label: copy.t('reviewExpires'), value: stamp(intent.expiresAt, timeZone) }] : []),
            { key: 'price', label: copy.t('reviewPrice'), value: `${intent.targetPrice} ${quote}` },
          ]}
        />
        <p className="ln-quiet">{copy.t('reviewOnce')}</p>
        {m.evaluation ? <p className="ln-quiet">{copy.t(m.evaluation.note)}</p> : null}
        {review.duplicate ? (
          <p className="ln-refused" role="note">
            {copy.t('reviewDuplicate')}
          </p>
        ) : null}
        {m.evaluation && !m.evaluation.canFire ? (
          <Choice checked={m.ack} disabled={m.busy !== null} onChange={m.setAck}>
            {copy.t('reviewAck')}
          </Choice>
        ) : null}
        <div className="ln-actions">
          <Key variant="line" disabled={m.busy !== null} onPress={m.act.back}>
            {copy.t('back')}
          </Key>
          <Key variant="lime" aria-busy={m.busy === 'create' || undefined} disabled={blocked} onPress={m.act.save}>
            {copy.t(m.busy === 'create' ? 'saving' : 'save')}
          </Key>
        </div>
      </section>
    </Pane>
  );
}

function YourAlerts({ m, prices }: { m: AlertsDeskModel; prices: Prices }) {
  const copy = alertsCopy.useCopy();
  const { state, view, setView } = m;
  return (
    <Pane
      title={copy.t('listTitle')}
      flush
      tools={
        <Key variant="quiet" disabled={m.busy !== null} onPress={m.reload}>
          {copy.t('refresh')}
        </Key>
      }
      foot={<p className="ln-quiet">{copy.t('listBoundary')}</p>}
    >
      <section
        data-testid="nf-card"
        className="ln-alert-list"
        aria-label={copy.t('listLabel')}
        aria-busy={state.status === 'loading' || undefined}
      >
        <div className="ln-alert-find" data-testid="alerts-find">
          <TextField
            label={copy.t('findLabel')}
            type="search"
            autoComplete="off"
            placeholder={copy.t('findPlaceholder')}
            value={view.search}
            disabled={state.status !== 'ready'}
            onChange={(event) => setView({ ...view, search: event.target.value })}
          />
          <ChooseField
            chevron
            label={copy.t('statusFilterLabel')}
            value={view.status}
            disabled={state.status !== 'ready'}
            onChange={(value) => {
              const next = (['all', ...STATUSES] as const).find((v) => v === value);
              if (next) setView({ ...view, status: next satisfies AlertStatusFilter });
            }}
            options={[{ value: 'all', label: copy.t('statusAll') }, ...STATUSES.map((value) => ({ value, label: copy.t(STATUS[value]) }))]}
          />
          <ChooseField
            chevron
            label={copy.t('sortLabel')}
            value={view.sort}
            disabled={state.status !== 'ready'}
            onChange={(value) => {
              const next = SORTS.find(([id]) => id === value)?.[0];
              if (next) setView({ ...view, sort: next satisfies AlertSort });
            }}
            options={SORTS.map(([value, key]) => ({ value, label: copy.t(key) }))}
          />
        </div>
        {state.status === 'loading' ? (
          <div role="status" aria-label={copy.t('loadingList')}>
            <Skel rows={5} label={copy.t('loadingList')} />
          </div>
        ) : state.status === 'failed' ? (
          <Fail
            name={copy.t('listFailed')}
            action={
              <Key variant="line" onPress={m.reload}>
                {copy.t('retry')}
              </Key>
            }
          />
        ) : state.items.length === 0 ? (
          <Note disc="bell" name={copy.t('emptyTitle')} sub={copy.t('emptyBody')} />
        ) : m.shown.length === 0 ? (
          <Note disc="search" name={copy.t('noMatchTitle')} sub={copy.t('noMatchBody')} />
        ) : (
          <AlertRows m={m} prices={prices} />
        )}
      </section>
    </Pane>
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
  const condition = conditionOf(alert);
  if ((condition === 'greater_than' && now >= target) || (condition === 'less_than' && now <= target))
    return (
      <span className="ln-dist" data-near="met">
        {t('Past its level')}
      </span>
    );
  const gap = sub(target, now);
  const share = ratio(gap, now);
  if (share === null) return <span className="ln-dist">{t('Price unknown')}</span>;
  const up = gap > 0n;
  const size = share < 0n ? -share : share;
  const near = size <= (dec('0.02') ?? 0n);
  return (
    <span className="ln-dist" data-near={near || undefined}>
      <span className="ln-sr">{t(up ? 'Rise needed' : 'Fall needed')}</span>
      <span className="ln-dist-share">
        <span aria-hidden="true">{up ? '▲ ' : '▼ '}</span>
        {num.share(str(size))}
      </span>
      <span className="ln-dist-gap">{num.marketPrice(market, str(gap < 0n ? -gap : gap))}</span>
    </span>
  );
}

function AlertRows({ m, prices }: { m: AlertsDeskModel; prices: Prices }) {
  const copy = alertsCopy.useCopy();
  const { t } = notifyCopy.useCopy();
  const { timeZone } = usePreferences();
  const heads = [
    ['name', t('Alert')],
    ['cond', t('When it fires')],
    ['last', t('Last price')],
    ['dist', t('Distance to trigger')],
    ['state', t('State')],
    ['dates', t('Dates')],
  ] as const;
  const words = (value: AlertCondition) => copy.t(CONDITION_KEY[value]);
  const stopped = m.busy !== null || m.unsure !== null;
  return (
    <div className="ln-alerts">
      <div className="ln-alerts-head" aria-hidden="true">
        {heads.map(([area, word]) => (
          <span key={area} className={`ln-h-${area}`}>
            {word}
          </span>
        ))}
        <span className="ln-h-act" />
      </div>
      <ul className="ln-alerts-rows" data-testid="alerts-list">
        {m.shown.map((alert) => {
          const market = m.marketOf(alert.marketId);
          const name = market?.label ?? copy.t('unlistedMarket');
          const kind = alert.kind === 'price' ? null : copy.t(KIND[alert.kind]);
          const last = priceOf(prices, market);
          const live = alert.status === 'active' || alert.status === 'stopped';
          const quote = alert.kind === 'price' && market ? ` ${market.quote}` : '';
          return (
            <li key={alert.id} data-testid="alert-row" data-status={alert.status}>
              <span className="ln-c-name">
                <span data-testid="nf-title">{alert.name ? alert.name : kind ? `${name} · ${kind}` : name}</span>
                {alert.name ? <span data-testid="alert-market">{kind ? `${name} · ${kind}` : name}</span> : null}
              </span>
              <span className="ln-c-cond">
                <span data-testid="nf-body">
                  {copy.t('condition', { side: words(conditionOf(alert)), price: alert.targetPrice }) +
                    quote +
                    (alert.source && alert.source !== 'mark' ? ` · ${copy.t(SOURCE_KEY[alert.source])}` : '')}
                </span>
                {(alert.extras ?? []).map((extra, index) => (
                  <span data-testid="nf-body" key={index}>
                    {copy.t('listAnd', { side: words(extra.condition), price: extra.targetPrice }) + quote}
                  </span>
                ))}
                {alert.message ? <span data-testid="nf-body">{alert.message}</span> : null}
                {alert.wait ? <q data-testid="nf-body">{alert.wait.sentence}</q> : null}
                {alert.frequency === 'every_crossing' ? (
                  <span data-testid="alert-repeats">
                    {copy.t('repeatList', { count: String(alert.fireCount ?? 0) }) +
                      (alert.lastFiredAt ? ` · ${copy.t('repeatLast', { when: stamp(alert.lastFiredAt, timeZone) })}` : '')}
                  </span>
                ) : null}
                {alert.status === 'stopped' && alert.stopReason === 'burst' ? (
                  <span data-testid="alert-stop-reason">{copy.t(alert.kind === 'price' ? 'stoppedBurst' : 'stoppedBurstNoResume')}</span>
                ) : null}
              </span>
              <span className="ln-c-last app-num">
                <span className="ln-sr">{heads[2][1]}: </span>
                {last && market ? num.marketPrice(market, last) : prices.status === 'loading' ? NO_FIGURE : t('Price unknown')}
              </span>
              <span className="ln-c-dist app-num">
                <Distance alert={alert} last={last} market={market} />
              </span>
              <span className="ln-c-state" data-testid="alert-status">
                <StatusWord tone={alert.status === 'active' ? 'live' : alert.status === 'stopped' ? 'waiting' : 'plain'}>
                  {copy.t(STATUS[alert.status])}
                </StatusWord>
              </span>
              <span className="ln-c-dates" data-testid="alert-dates">
                {copy.t('created', { when: stamp(alert.createdAt, timeZone) }) +
                  (live && alert.updatedAt && Date.parse(alert.updatedAt) > Date.parse(alert.createdAt)
                    ? ` · ${copy.t('modifiedAt', { when: stamp(alert.updatedAt, timeZone) })}`
                    : '') +
                  (alert.firedAt ? ` · ${copy.t('firedAt', { when: stamp(alert.firedAt, timeZone) })}` : '') +
                  (alert.expiresAt
                    ? ` · ${copy.t(alert.status === 'expired' ? 'expiredAt' : 'expiresAt', { when: stamp(alert.expiresAt, timeZone) })}`
                    : '')}
              </span>
              <span className="ln-c-act">
                {alert.kind === 'price' && live ? (
                  <Key
                    variant="quiet"
                    disabled={stopped}
                    aria-label={copy.t(alert.status === 'active' ? 'pauseAria' : 'resumeAria', { market: name })}
                    onPress={() => m.act.setActive(alert)}
                  >
                    {copy.t(alert.status === 'active' ? 'pauseAlert' : 'resumeAlert')}
                  </Key>
                ) : null}
                {canEdit(alert) && m.editing !== alert.id ? (
                  <Key
                    variant="quiet"
                    disabled={stopped}
                    aria-label={copy.t('editAria', { market: name })}
                    onPress={() => m.setEditing(alert.id)}
                  >
                    {copy.t('editAlert')}
                  </Key>
                ) : null}
                {live && m.asking !== alert.id ? (
                  <Key
                    variant="quiet"
                    disabled={stopped}
                    aria-label={copy.t('cancelAria', { market: name })}
                    onPress={() => m.setAsking(alert.id)}
                  >
                    {copy.t('cancelAlert')}
                  </Key>
                ) : null}
                {m.askingDelete !== alert.id ? (
                  <Key
                    variant="quiet"
                    disabled={stopped}
                    aria-label={copy.t('deleteAria', { market: name })}
                    onPress={() => m.setAskingDelete(alert.id)}
                  >
                    {copy.t('deleteAlert')}
                  </Key>
                ) : null}
              </span>
              <div className="ln-c-ask">
                {m.editing === alert.id && canEdit(alert) ? (
                  <EditAlert
                    alert={alert}
                    quote={market?.quote ?? ''}
                    busy={m.busy === alert.id}
                    onClose={() => m.setEditing(null)}
                    onSave={(edit) => m.act.saveEdit(alert, edit)}
                  />
                ) : null}
                {m.askingDelete === alert.id ? (
                  <Ask
                    words={copy.t('deleteAsk')}
                    keep={copy.t('deleteKeep')}
                    go={copy.t(m.busy === alert.id ? 'deleting' : 'deleteConfirm')}
                    busy={m.busy}
                    id={alert.id}
                    onKeep={() => m.setAskingDelete(null)}
                    onGo={() => m.act.remove(alert)}
                  />
                ) : null}
                {m.asking === alert.id ? (
                  <Ask
                    words={copy.t('cancelAsk')}
                    keep={copy.t('cancelKeep')}
                    go={copy.t(m.busy === alert.id ? 'cancelling' : 'cancelConfirm')}
                    busy={m.busy}
                    id={alert.id}
                    onKeep={() => m.setAsking(null)}
                    onGo={() => m.act.cancel(alert)}
                  />
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Ask({
  words,
  keep,
  go,
  busy,
  id,
  onKeep,
  onGo,
}: {
  words: string;
  keep: string;
  go: string;
  busy: string | null;
  id: string;
  onKeep: () => void;
  onGo: () => void;
}) {
  return (
    <div role="group" aria-label={words} className="ln-ask">
      <p>{words}</p>
      <div className="ln-actions">
        <Key variant="quiet" disabled={busy !== null} onPress={onKeep}>
          {keep}
        </Key>
        <Key variant="line" aria-busy={busy === id || undefined} disabled={busy !== null} onPress={onGo}>
          {go}
        </Key>
      </div>
    </div>
  );
}

function EditAlert({
  alert,
  quote,
  busy,
  onSave,
  onClose,
}: {
  alert: PriceAlert;
  quote: string;
  busy: boolean;
  onSave: (edit: ReturnType<typeof editDiff>) => void;
  onClose: () => void;
}) {
  const copy = alertsCopy.useCopy();
  const [form, setForm] = useState(() => editStart(alert));
  const [touched, setTouched] = useState(false);
  const priceBad = priceProblem(form.price) !== null;
  const expiryBad = expiryProblem(form.expires) !== null;
  const edit = editDiff(alert, form);
  const nothing = Object.keys(edit).length === 0;
  return (
    <form
      aria-label={copy.t('editTitle')}
      data-testid="alert-edit"
      className="ln-alert-edit"
      onSubmit={(event) => {
        event.preventDefault();
        setTouched(true);
        if (busy || priceBad || expiryBad || nothing) return;
        onSave(edit);
      }}
    >
      <ChooseField
        chevron
        label={copy.t('editConditionLabel')}
        value={form.condition}
        disabled={busy}
        onChange={(value) => {
          const next = ALERT_CONDITIONS.find((c) => c === value);
          if (next) setForm({ ...form, condition: next });
        }}
        options={ALERT_CONDITIONS.map((value) => ({ value, label: copy.t(CONDITION_KEY[value]) }))}
      />
      <TextField
        label={copy.t('priceLabel', { quote })}
        inputMode="decimal"
        autoComplete="off"
        maxLength={64}
        value={form.price}
        disabled={busy}
        bad={priceBad}
        aria-invalid={priceBad}
        hint={priceBad ? copy.t(form.price.trim() === '' ? 'priceEmpty' : 'priceInvalid') : copy.t('priceHint')}
        onChange={(event) => setForm({ ...form, price: event.target.value })}
      />
      {alert.kind === 'price' ? (
        <ChooseField
          chevron
          label={copy.t('sourceLabel')}
          hint={form.source === 'mark' ? copy.t('sourceMidHint') : undefined}
          value={form.source}
          disabled={busy}
          onChange={(value) => {
            const next = ALERT_SOURCES.find((s) => s === value);
            if (next) setForm({ ...form, source: next });
          }}
          options={ALERT_SOURCES.map((value) => ({ value, label: copy.t(DESK_SOURCE[value]) }))}
        />
      ) : null}
      <TextField
        label={copy.t('nameLabel')}
        autoComplete="off"
        value={form.name}
        disabled={busy}
        onChange={(event) => setForm({ ...form, name: event.target.value })}
      />
      <TextField
        label={copy.t('messageLabel')}
        autoComplete="off"
        value={form.message}
        disabled={busy}
        onChange={(event) => setForm({ ...form, message: event.target.value })}
      />
      <TextField
        label={copy.t('expiresLabel')}
        type="datetime-local"
        value={form.expires}
        disabled={busy}
        bad={expiryBad}
        aria-invalid={expiryBad}
        hint={expiryBad ? copy.t('expiresInvalid') : copy.t('expiresHint')}
        onChange={(event) => setForm({ ...form, expires: event.target.value })}
      />
      {(alert.extras ?? []).length > 0 ? <p className="ln-quiet">{copy.t('editExtrasKept')}</p> : null}
      {touched && nothing && !priceBad && !expiryBad ? (
        <p className="ln-quiet" role="status">
          {copy.t('editNothing')}
        </p>
      ) : null}
      <div className="ln-actions">
        <Key variant="quiet" disabled={busy} onPress={onClose}>
          {copy.t('editClose')}
        </Key>
        <Key variant="line" type="submit" aria-busy={busy || undefined} disabled={busy}>
          {copy.t(busy ? 'editSaving' : 'editSave')}
        </Key>
      </div>
    </form>
  );
}

function FiringDelivery({ row, copy }: { row: AlertTrigger; copy: Copy }) {
  const { timeZone } = usePreferences();
  const channels = sortDeliveries(row.deliveries ?? []);
  const name = (d: Delivery) => copy.t(d.channel === 'email' ? 'deliveryEmail' : d.channel === 'push' ? 'deliveryPush' : 'deliveryInApp');
  if (channels.length === 0 && !row.webhook) return null;
  return (
    <ul className="ln-fired" data-testid="alert-trigger-delivery">
      {channels.map((d) => (
        <li key={d.channel} data-testid="alert-trigger-channel" data-channel={d.channel} data-status={d.status}>
          {d.channel === 'inapp' ? (
            <span>{d.status === 'accepted' ? copy.t('logInApp') : copy.t('logChannelPending', { channel: name(d) })}</span>
          ) : d.status === 'accepted' ? (
            <span>{copy.t('logChannelHanded', { channel: name(d) })}</span>
          ) : d.status === 'refused' ? (
            <>
              <span>{copy.t('logChannelNotSent', { channel: name(d) })}</span>
              {d.refusalCode === 'channel.not_configured' && (d.channel === 'email' || d.channel === 'push') ? (
                <OffLine
                  code={d.channel === 'email' ? 'vendor.email' : 'vendor.push'}
                  sentence={copy.t(d.channel === 'email' ? 'deliveryEmailOff' : 'deliveryPushOff')}
                />
              ) : (
                <span className="ln-code" lang="zxx">
                  {d.refusalCode ? <RefusalReference code={d.refusalCode} /> : ''}
                </span>
              )}
            </>
          ) : d.status === 'pending' ? (
            <span>{copy.t('logChannelPending', { channel: name(d) })}</span>
          ) : (
            <span>{copy.t('logChannelFailed', { channel: name(d) })}</span>
          )}
        </li>
      ))}
      {row.webhook ? (
        <li data-testid="alert-trigger-webhook" data-status={row.webhook.status}>
          <span data-testid="alert-webhook-state">
            {row.webhook.status === 'delivered'
              ? copy.t('logWebhookDelivered')
              : row.webhook.status === 'failed'
                ? copy.t('logWebhookFailed', { count: String(row.webhook.attempts.length) })
                : row.webhook.nextAttemptAt && row.webhook.attempts.length > 0
                  ? copy.t('logWebhookPending', { when: stamp(row.webhook.nextAttemptAt, timeZone, Date.now(), true) })
                  : copy.t('logWebhookSending')}
          </span>
          {row.webhook.attempts.length > 0 ? (
            <ol className="ln-fired" data-testid="alert-webhook-attempts">
              {row.webhook.attempts.map((a) => (
                <li key={a.n} data-testid="alert-webhook-attempt" data-status={a.status ?? ''} data-cause={a.cause}>
                  <span>
                    {copy.t('logWebhookAttempt', {
                      n: String(a.n),
                      when: stamp(a.at, timeZone, Date.now(), true),
                      result: a.status === null ? copy.t('logWebhookNoAnswer') : copy.t('logWebhookStatus', { status: String(a.status) }),
                    })}
                  </span>
                  <span>{copy.t(CAUSE_KEY[a.cause])}</span>
                </li>
              ))}
            </ol>
          ) : null}
        </li>
      ) : null}
    </ul>
  );
}

function TriggerHistory({ m }: { m: AlertsDeskModel }) {
  const copy = alertsCopy.useCopy();
  const { timeZone } = usePreferences();
  const state = m.triggers;
  const sending = state.status === 'ready' && state.page.items.some((row) => row.webhook?.status === 'pending');
  useTimeout(m.reloadTriggers, sending ? PENDING_REFRESH_MS : null, state);
  const label = (id: string) => m.marketOf(id)?.label ?? copy.t('unlistedMarket');
  return (
    <Pane
      title={copy.t('logTitle')}
      flush
      tools={
        <Key variant="quiet" data-testid="alerts-log-refresh" onPress={m.reloadTriggers}>
          {copy.t('refresh')}
        </Key>
      }
      foot={
        state.status === 'ready' && state.page.items.length > 0 ? (
          <p className="ln-quiet" data-testid="alerts-log-kept">
            {copy.t('logKept', { days: String(state.page.retentionDays) })}
          </p>
        ) : undefined
      }
    >
      <section
        aria-label={copy.t('logTitle')}
        aria-busy={state.status === 'loading' || undefined}
        data-testid="alerts-log"
        className="ln-alert-log"
      >
        {state.status === 'loading' ? (
          <div role="status" aria-label={copy.t('logLoading')}>
            <Skel rows={2} label={copy.t('logLoading')} />
          </div>
        ) : state.status === 'failed' ? (
          <Fail
            name={copy.t('logFailed')}
            action={
              <Key variant="line" onPress={m.reloadTriggers}>
                {copy.t('retry')}
              </Key>
            }
          />
        ) : state.status === 'off' ? (
          <Note disc="bell" name={copy.t('logOffTitle')} sub={copy.t('logOffBody')} />
        ) : state.page.items.length === 0 ? (
          <Note disc="bell" name={copy.t('logEmptyTitle')} sub={copy.t('logEmptyBody')} />
        ) : (
          <ul className="ln-log-rows" data-testid="alerts-log-list">
            {state.page.items.map((row) => (
              <li key={`${row.alertId}:${row.seq ?? 1}`} data-testid="alert-trigger">
                <span data-testid="nf-title" className="ln-log-market">
                  {label(row.marketId)}
                </span>
                <span data-testid="nf-body" className="ln-log-what">
                  {copy.t('logRow', { side: copy.t(CONDITION_KEY[row.condition]), price: row.targetPrice, mark: row.markPrice })}
                </span>
                <span data-testid="alert-trigger-when" className="ln-log-when">
                  {copy.t('logWhen', { when: stamp(row.firedAt, timeZone) })}
                </span>
                <FiringDelivery row={row} copy={copy} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </Pane>
  );
}
