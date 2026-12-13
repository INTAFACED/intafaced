import { type ReactNode, useId, useMemo, useState } from 'react';
import { Button, Radio, type MoneyStatus } from '@intafaced/ui/lit';
import { KeyValue, SelectField, StatusChip, TextField } from '@intafaced/ui/lit/templates';
import type { z } from 'zod';
import type { recurringRuleSchema } from '@intafaced/contracts/trade-recurring-procedures';
import { useApi, useSession } from '../../../session';
import { useWallet } from '../../../protocol';
import { useVenueMode } from '../../use-venue-mode';
import { WalletBar, useOwner, useVenueApi, useWhenConnected } from '../../venue/VenueKit';
import { TestMark, VenueFrame } from '../../venue/volt/VoltVenue';
import { draftId, preparedAnswerSchema, walletTypedData, type VenueUp } from '../../venue-api';
import type { ApiResult } from '../../../../shared/api';
import { displayAmount } from '../../../../shared/money';
import { useResource } from '../../../../shared/resource';
import { usePreferences } from '../../../../shared/preferences';
import { stamp } from '../../../../shared/time';
import { createRoomApi, type RoomApi } from './api';
import { roomCopy } from './copy';
import { failed, type Failure, newRequestKey } from './guard';
import { PermissionPrompt, agentRows, approveBuilder } from './GridVenue';
import { InfoNote, RefusalNote } from './notes';
import { KitDialog, KitState, LinkButton, typedDecimal } from '../kit-parts';

type RecurringRule = z.output<typeof recurringRuleSchema>;

const DCA_HREF = '/trade/bots/dca';
const FREQUENCIES = [
  { value: 'hourly', label: 'Hourly' },
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
] as const;
type Frequency = (typeof FREQUENCIES)[number]['value'];

const STATUS_WORD: Record<RecurringRule['status'], string> = {
  signing: 'Waiting for your wallet',
  active: 'Active',
  suspended_insufficient_funds: 'Suspended: not enough funds',
  paused: 'Paused',
  completed: 'Finished: most to invest reached',
  terminated: 'Ended',
};
const STATUS_MARK: Record<RecurringRule['status'], MoneyStatus> = {
  signing: 'pending',
  active: 'done',
  suspended_insufficient_funds: 'pending',
  paused: 'pending',
  completed: 'unknown',
  terminated: 'unknown',
};
const OUTCOME_WORD: Record<RecurringRule['slots'][number]['outcome'], string> = {
  pending: 'Buying',
  bought: 'Bought',
  skipped_insufficient_funds: 'Skipped: not enough funds',
  skipped_not_permitted: 'Skipped',
};

function weightTotal(weights: readonly string[]): string | null {
  let cents = 0n;
  for (const w of weights) {
    const m = /^([0-9]+)(?:\.([0-9]{1,2}))?$/.exec(w.trim());
    if (!m) return null;
    cents += BigInt(m[1]!) * 100n + BigInt((m[2] ?? '').padEnd(2, '0'));
  }
  const whole = cents / 100n;
  const frac = cents % 100n;
  return frac === 0n ? whole.toString() : `${whole}.${frac.toString().padStart(2, '0').replace(/0$/, '')}`;
}

function useRoomApi(): RoomApi {
  const transport = useApi();
  return useMemo(() => createRoomApi(transport), [transport]);
}

function useWalletSteps(api: RoomApi, onSigning: (signing: boolean) => void) {
  const wallet = useWallet();
  const owner = useOwner();
  const connected = useWhenConnected(owner ?? '', onSigning);

  async function sign(typed: unknown): Promise<{ ok: true; signature: string } | { ok: false; failure: Failure }> {
    const parsed = preparedAnswerSchema.shape.prepared.shape.typedData.safeParse(typed);
    if (!parsed.success) return { ok: false, failure: failed('trade.recurring_wallet_failed') };
    onSigning(true);
    const signed = await wallet.sign({ kind: 'typedData', typedData: walletTypedData(parsed.data) }).finally(() => onSigning(false));
    if (signed.status === 'signed') return { ok: true, signature: signed.signature };
    return {
      ok: false,
      failure: failed(signed.status === 'rejected' ? 'trade.recurring_wallet_rejected' : 'trade.recurring_wallet_failed'),
    };
  }

  async function permit(rule: RecurringRule): Promise<ApiResult<RecurringRule>> {
    const next = rule.next;
    if (!next || !owner) return { ok: true, data: rule };
    const signed = await sign(next.typedData);
    if (!signed.ok) return signed.failure;
    return api.recurringSubmitPermission({
      ruleId: rule.ruleId,
      actionKey: next.actionKey,
      signature: { digest: next.digest, signature: signed.signature, signedBy: owner },
    });
  }

  return { owner, connected, sign, permit };
}

type RecurringView = 'create' | 'mine' | { manage: string };

export function RecurringBuyButton({ asset }: { asset: string }) {
  const { t } = roomCopy.useCopy();
  const { session } = useSession();
  const [open, setOpen] = useState<RecurringView | null>(() =>
    new URLSearchParams(window.location.search).get('open') === 'repeat-buy' ? 'create' : null,
  );
  const venueMode = useVenueMode();
  if (!session) return null;
  const venueUp = venueMode.mode === 'on' && venueMode.status.available ? venueMode.status : null;
  const title = t('Recurring buy');
  const description = t(
    'Buy a basket of coins on a schedule, on your own venue account. Each time, each coin is bought as one order there.',
  );
  const close = () => setOpen(null);
  const manage = (ruleId: string) => setOpen({ manage: ruleId });
  const dialog = !open ? null : !venueUp ? (
    <KitDialog title={title} description={description} onClose={close}>
      <RefusalNote failure={failed('trade.recurring_unavailable')} />
    </KitDialog>
  ) : open === 'create' ? (
    <RecurringEditor asset={asset} status={venueUp} title={title} description={description} onClose={close} onManage={manage} />
  ) : open === 'mine' ? (
    <KitDialog title={t('My recurring buys')} description={description} onClose={close}>
      <RecurringList onManage={manage} />
    </KitDialog>
  ) : (
    <RecurringManage ruleId={open.manage} onClose={() => setOpen('mine')} />
  );
  return (
    <>
      <Button tone="secondary" block onClick={() => setOpen('create')}>
        {t('Recurring buy')}
      </Button>
      <Button tone="secondary" block onClick={() => setOpen('mine')}>
        {t('My recurring buys')}
      </Button>
      {venueMode.mode === 'on' ? <VenueFrame mode={venueMode}>{dialog}</VenueFrame> : dialog}
    </>
  );
}

type Row = { symbol: string; weight: string; lowest: string; highest: string };

function DecimalField({
  label,
  value,
  onChange,
  places,
  unit,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  places: number;
  unit: string;
  disabled?: boolean;
}) {
  return (
    <TextField
      label={label}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      spellCheck={false}
      value={value}
      onChange={(raw) => {
        const next = typedDecimal(raw, places);
        if (next !== null) onChange(next);
      }}
      hint={unit}
      disabled={disabled}
    />
  );
}

function RecurringEditor({
  asset,
  status,
  title,
  description,
  onClose,
  onManage,
}: {
  asset: string;
  status: VenueUp;
  title: string;
  description: string;
  onClose: () => void;
  onManage?: (ruleId: string) => void;
}) {
  const { t } = roomCopy.useCopy();
  const api = useRoomApi();
  const venue = useVenueApi();
  const [signing, setSigning] = useState(false);
  const steps = useWalletSteps(api, setSigning);
  const [approvalDraft] = useState(() => draftId());
  const frame = (body: ReactNode) =>
    signing ? null : (
      <KitDialog title={title} description={description} onClose={onClose}>
        {body}
      </KitDialog>
    );
  const markets = useResource((signal) => venue.markets(signal), 'recurring-venue-markets');
  const spot = useMemo(
    () =>
      markets.resource.status === 'ready'
        ? markets.resource.data.value.filter((m) => m.kind === 'spot' && m.quoteAsset === 'USDC').map((m) => m.symbol)
        : [],
    [markets.resource],
  );
  const first = `${asset}-USDC`;
  const [rows, setRows] = useState<Row[]>([{ symbol: first, weight: '100', lowest: '', highest: '' }]);
  const [funding, setFunding] = useState<'venue' | 'card'>('venue');
  const [amount, setAmount] = useState('');
  const [frequency, setFrequency] = useState<Frequency>('daily');
  const [maxInvestment, setMaxInvestment] = useState('');
  const [requestId, setRequestId] = useState(() => newRequestKey('recurring'));
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [detail, setDetail] = useState<string | null>(null);
  const [saved, setSaved] = useState<RecurringRule | null>(null);
  const set = (i: number, patch: Partial<Row>) => setRows((all) => all.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const { timeZone } = usePreferences();

  if (saved) {
    return frame(
      <div className="lt-stack">
        <p role="status">
          {saved.status === 'signing'
            ? t('Saved. Nothing is bought until your wallet signs the permission.')
            : t('Saved. It buys {amount} {asset} each time, starting now.', {
                amount: displayAmount(saved.amount),
                asset: saved.quoteAsset,
              })}
        </p>
        {saved.nextRunAt ? <p>{t('Next buy: {when}', { when: stamp(saved.nextRunAt, timeZone) })}</p> : null}
        {onManage ? (
          <Button tone="primary" onClick={() => onManage(saved.ruleId)}>
            {t('Manage it: pause, change or end')}
          </Button>
        ) : null}
        <LinkButton href={DCA_HREF}>{t('Open my recurring buys')}</LinkButton>
      </div>,
    );
  }

  async function save() {
    if (busy || funding === 'card') return;
    setBusy(true);
    setFailure(null);
    setDetail(null);
    const input = {
      clientRequestId: requestId,
      owner: steps.owner,
      funding,
      basket: rows.map((r) => ({ symbol: r.symbol, weightPct: r.weight, lowestPrice: r.lowest, highestPrice: r.highest })),
      amount,
      frequency,
      maxInvestment,
    };
    const send = () => steps.connected(() => api.recurringCreate(input));
    let made = await send();
    if (!made.ok && made.code === 'trade.recurring_builder_fee_unapproved' && steps.owner) {
      const refused = await approveBuilder(
        venue,
        steps.connected,
        status.builder,
        steps.owner,
        approvalDraft,
        steps.sign,
        'trade.recurring_builder_fee_unapproved',
      );
      made = refused ?? (await send());
    }
    if (made.ok) made = await steps.permit(made.data);
    setBusy(false);
    if (made.ok) return setSaved(made.data);
    setFailure(made);
    if (made.code === 'trade.recurring_weights_not_100') {
      const total = weightTotal(rows.map((r) => r.weight));
      if (total !== null) setDetail(t('The weights add up to {total}%. They must add up to 100%.', { total }));
    }
    if (made.code === 'trade.recurring_price_range_inverted') {
      const n = rows.findIndex((r) => r.lowest !== '' && r.highest !== '' && Number(r.lowest) >= Number(r.highest));
      if (n >= 0) setDetail(t('Coin {n}: the lowest price must be below the highest price.', { n: String(n + 1) }));
    }
    const unfinished = made.reason === 'uncertain' || made.reason === 'aborted';
    if (!unfinished && made.code !== 'trade.recurring_wallet_rejected' && made.code !== 'trade.recurring_wallet_failed')
      setRequestId(newRequestKey('recurring'));
  }

  return frame(
    <div className="lt-stack">
      <WalletBar />
      <InfoNote>
        {t(
          'It trades on your own {venue} account, under an agent permission your wallet signs once. It can place and cancel orders there, never withdraw.',
          { venue: status.venue.displayName },
        )}{' '}
        <TestMark test={status.test} />
      </InfoNote>
      <fieldset className="lt-stack" aria-label={t('Pay with')}>
        <legend>{t('Pay with')}</legend>
        <Radio name="recurring-funding" checked={funding === 'venue'} onSelect={() => setFunding('venue')}>
          {t('USDC on your venue account')}
        </Radio>
        <Radio name="recurring-funding" checked={funding === 'card'} onSelect={() => setFunding('card')}>
          {t('Card')}
        </Radio>
      </fieldset>
      {funding === 'card' ? (
        <InfoNote tone="warn">
          {t('Card funding needs the card processor, which is switched off in this build. Nothing is saved with a card.')}
        </InfoNote>
      ) : null}
      {rows.map((row, i) => {
        const n = String(i + 1);
        return (
          <fieldset key={i} className="lt-stack" aria-label={t('Coin {n} in the basket', { n })}>
            <SelectField
              label={t('Coin {n}', { n })}
              value={row.symbol}
              onChange={(symbol) => set(i, { symbol })}
              disabled={busy}
              options={[...new Set([row.symbol, ...spot])].map((s) => ({ value: s, label: s.replace(/-USDC$/, '') }))}
            />
            <DecimalField
              label={t('Weight {n}, %', { n })}
              value={row.weight}
              onChange={(v) => set(i, { weight: v })}
              places={2}
              unit="%"
              disabled={busy}
            />
            <DecimalField
              label={t('Lowest price {n}', { n })}
              value={row.lowest}
              onChange={(v) => set(i, { lowest: v })}
              places={8}
              unit="USDC"
              disabled={busy}
            />
            <DecimalField
              label={t('Highest price {n}', { n })}
              value={row.highest}
              onChange={(v) => set(i, { highest: v })}
              places={8}
              unit="USDC"
              disabled={busy}
            />
          </fieldset>
        );
      })}
      <Button
        tone="secondary"
        disabled={busy || rows.length >= 10}
        onClick={() =>
          setRows((all) => [
            ...all,
            { symbol: spot.find((s) => !all.some((r) => r.symbol === s)) ?? first, weight: '', lowest: '', highest: '' },
          ])
        }
      >
        {t('Add a coin')}
      </Button>
      <DecimalField label={t('Amount each time (USDC)')} value={amount} onChange={setAmount} places={2} unit="USDC" disabled={busy} />
      <SelectField
        label={t('How often')}
        value={frequency}
        onChange={(next) => setFrequency(next as Frequency)}
        disabled={busy}
        options={FREQUENCIES.map((f) => ({ value: f.value, label: t(f.label) }))}
      />
      <DecimalField
        label={t('Most to invest (USDC)')}
        value={maxInvestment}
        onChange={setMaxInvestment}
        places={2}
        unit="USDC"
        disabled={busy}
      />
      <p className="lt-hint">{t('Leave it blank and the recurring buy never ends by itself.')}</p>
      <Button tone="primary" disabled={busy || funding === 'card'} onClick={() => void save()}>
        {t('Save')}
      </Button>
      {detail ? <p role="alert">{detail}</p> : null}
      {failure ? <RefusalNote failure={failure} /> : null}
    </div>,
  );
}

export function RecurringRoom({ path }: { path: string }) {
  const { t } = roomCopy.useCopy();
  const { session } = useSession();
  const venueMode = useVenueMode();
  const url = new URL(path, 'http://x');
  const share = url.searchParams.get('share');
  const body = !session ? (
    <KitState
      kind="refused"
      title={t('You are signed out')}
      body={t('Sign in to see your recurring buys.')}
      action={{ label: t('Sign in'), href: `/login?redirect=${encodeURIComponent(url.pathname + url.search)}` }}
    />
  ) : share ? (
    <RecurringShare ruleId={share} />
  ) : (
    <RecurringList />
  );
  return (
    <div className="lt-room">
      <header>
        <h1 className="lt-title">{share ? t('Recurring buy result') : t('Recurring buy (DCA)')}</h1>
      </header>
      {venueMode.mode === 'on' ? <VenueFrame mode={venueMode}>{body}</VenueFrame> : body}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const titleId = useId();
  return (
    <section className="lt-stack" aria-labelledby={titleId}>
      <h2 id={titleId}>{title}</h2>
      {children}
    </section>
  );
}

function RecurringList({ onManage }: { onManage?: (ruleId: string) => void } = {}) {
  const { t } = roomCopy.useCopy();
  const { timeZone } = usePreferences();
  const api = useRoomApi();
  const list = useResource((signal) => api.recurringList(signal), 'recurring-list');
  const [open, setOpen] = useState<string | null>(null);
  if (list.resource.status === 'loading') return <p className="lt-hint">{t('Checking')}</p>;
  if (list.resource.status === 'failed') return <RefusalNote failure={list.resource.failure} retry={list.reload} />;
  const rules = list.resource.data;
  return (
    <Section title={t('My recurring buys')}>
      <p className="lt-hint">{t('Set one up from any coin page with Recurring buy.')}</p>
      {rules.length === 0 ? (
        <KitState kind="empty" title={t('You have no recurring buys')} body={t('A recurring buy you save shows here.')} />
      ) : (
        <table className="lt-table" aria-label={t('My recurring buys')}>
          <thead>
            <tr>
              <th scope="col">{t('Recurring buy')}</th>
              <th scope="col">{t('State')}</th>
              <th scope="col" data-align="end">
                {t('Amount each time')}
              </th>
              <th scope="col">{t('Next buy')}</th>
              <th scope="col">{t('Action')}</th>
            </tr>
          </thead>
          <tbody>
            {rules.map((rule) => (
              <tr key={rule.ruleId}>
                <td>{t('Recurring buy {basket}', { basket: basketLine(rule) })}</td>
                <td>
                  <StatusChip status={STATUS_MARK[rule.status]} label={t(STATUS_WORD[rule.status] as 'Active')} />
                </td>
                <td data-align="end">
                  {displayAmount(rule.amount)} {rule.quoteAsset}
                </td>
                <td>{nextBuyText(rule, timeZone, t)}</td>
                <td>
                  <Button tone="secondary" onClick={() => (onManage ? onManage(rule.ruleId) : setOpen(rule.ruleId))}>
                    {t('Manage')}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {open ? (
        <RecurringManage
          ruleId={open}
          onClose={() => {
            setOpen(null);
            list.reload();
          }}
        />
      ) : null}
    </Section>
  );
}

function nextBuyText(rule: RecurringRule, timeZone: ReturnType<typeof usePreferences>['timeZone'], t: (typeof roomCopy)['t']) {
  if (rule.status === 'paused') return t('None while paused');
  if (rule.status === 'signing') return t('Once your wallet signs');
  return rule.nextRunAt && (rule.status === 'active' || rule.status === 'suspended_insufficient_funds')
    ? stamp(rule.nextRunAt, timeZone)
    : t('None');
}

const basketLine = (rule: RecurringRule) => rule.basket.map((b) => `${b.baseAsset} ${displayAmount(b.weightPct)}%`).join(', ');

function RecurringManage({ ruleId, onClose }: { ruleId: string; onClose: () => void }) {
  const { t } = roomCopy.useCopy();
  const api = useRoomApi();
  const [rule, setRule] = useState<RecurringRule | null>(null);
  const read = useResource((signal) => api.recurringGet(ruleId, signal), `recurring-get:${ruleId}`);
  const shown = rule ?? (read.resource.status === 'ready' ? read.resource.data : null);
  const [amount, setAmount] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [signing, setSigning] = useState(false);
  const { owner, connected, permit } = useWalletSteps(api, setSigning);
  const { timeZone } = usePreferences();
  const ended = shown ? shown.status === 'terminated' || shown.status === 'completed' : true;
  const isRevoke = shown?.next?.step === 'revoke_agent';
  const isRenew = !isRevoke && shown?.venue.needsRenewal === true;
  const waits = Boolean(shown?.next) || shown?.status === 'signing' || (isRenew && !ended);

  async function permitWaiting(rule: RecurringRule): Promise<ApiResult<RecurringRule>> {
    if (rule.next) return permit(rule);
    const prepared = await connected(() => api.recurringPrepare(rule.ruleId));
    return prepared.ok ? permit(prepared.data) : prepared;
  }

  async function run(f: () => Promise<ApiResult<RecurringRule>>, done: (r: RecurringRule) => string) {
    setBusy(true);
    setFailure(null);
    const res = await f();
    setBusy(false);
    if (!res.ok) return setFailure(res);
    setRule(res.data);
    setNote(done(res.data));
  }

  if (signing) return null;
  return (
    <KitDialog title={t('Manage recurring buy')} description={shown ? basketLine(shown) : t('Checking')} onClose={onClose}>
      {!shown ? (
        read.resource.status === 'failed' ? (
          <RefusalNote failure={read.resource.failure} retry={read.reload} />
        ) : null
      ) : (
        <div className="lt-stack">
          <KeyValue
            rows={[
              { label: t('State'), value: t(STATUS_WORD[shown.status] as 'Active') },
              { label: t('How often'), value: t(FREQUENCIES.find((f) => f.value === shown.frequency)!.label) },
              { label: t('Next buy'), value: nextBuyText(shown, timeZone, t) },
              { label: t('Pays from'), value: t('USDC on your venue account') },
              {
                label: t('Most to invest'),
                value: shown.maxInvestment === null ? t('Not set') : `${displayAmount(shown.maxInvestment)} ${shown.quoteAsset}`,
              },
              ...agentRows(shown.venue, t),
            ]}
          />
          <TestMark test={shown.venue.test} />
          {waits ? (
            <PermissionPrompt
              revoke={isRevoke}
              renew={isRenew}
              disabled={busy || !owner}
              onSign={() =>
                void run(
                  () => permitWaiting(shown),
                  () => t('Agent permission updated.'),
                )
              }
            />
          ) : null}
          {shown.status === 'suspended_insufficient_funds' ? (
            <InfoNote tone="warn">
              {t('Suspended: your venue account had less than {amount} {asset} free. It resumes by itself once the funds arrive.', {
                amount: displayAmount(shown.amount),
                asset: shown.quoteAsset,
              })}
            </InfoNote>
          ) : null}
          <DecimalField
            label={t('Amount each time (USDC)')}
            value={amount ?? shown.amount}
            onChange={setAmount}
            places={2}
            unit={shown.quoteAsset}
            disabled={busy || ended}
          />
          <Button
            tone="primary"
            disabled={busy || ended}
            onClick={() =>
              void run(
                () => api.recurringUpdate({ ruleId, amount: amount ?? shown.amount, maxInvestment: shown.maxInvestment }),
                (r) =>
                  t('Saved. The next buy spends {amount} {asset}; earlier buys are unchanged.', {
                    amount: displayAmount(r.amount),
                    asset: r.quoteAsset,
                  }),
              )
            }
          >
            {t('Save')}
          </Button>
          {shown.status === 'paused' ? (
            <Button
              tone="secondary"
              disabled={busy}
              onClick={() =>
                void run(
                  () => api.recurringResume(ruleId),
                  (r) =>
                    r.nextRunAt
                      ? t('Resumed. The next buy is {when}; a date missed while paused is not bought late.', {
                          when: stamp(r.nextRunAt, timeZone),
                        })
                      : t('Resumed.'),
                )
              }
            >
              {t('Resume')}
            </Button>
          ) : shown.status === 'active' || shown.status === 'suspended_insufficient_funds' ? (
            <Button
              tone="secondary"
              disabled={busy}
              onClick={() =>
                void run(
                  () => api.recurringPause(ruleId),
                  () => t('Paused. Nothing is bought until you resume it.'),
                )
              }
            >
              {t('Pause')}
            </Button>
          ) : null}
          <Slots rule={shown} />
          {shown.conversions.length > 0 ? (
            <KeyValue
              rows={shown.conversions.map((c) => ({
                label: t('Converted {coin}', { coin: c.symbol.replace(/-USDC$/, '') }),
                value: `${displayAmount(c.filled)} → ${displayAmount(c.received)} ${shown.quoteAsset}`,
              }))}
            />
          ) : null}
          <LinkButton href={`${DCA_HREF}?share=${encodeURIComponent(shown.ruleId)}`}>{t('Open the share page')}</LinkButton>
          {shown.status !== 'terminated' ? (
            <Button tone="secondary" disabled={busy} onClick={() => setConfirming(true)}>
              {t('End this recurring buy')}
            </Button>
          ) : null}
          {note ? <p role="status">{note}</p> : null}
          {failure ? <RefusalNote failure={failure} /> : null}
        </div>
      )}
      {confirming && shown ? (
        <Confirm
          title={t('End this recurring buy?')}
          body={t('No buy runs again, and the coins it bought are sold for {asset} once, at the venue’s best bid.', {
            asset: shown.quoteAsset,
          })}
          action={t('End and convert to {asset}', { asset: shown.quoteAsset })}
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false);
            void run(
              () => api.recurringTerminate(ruleId),
              () => t('Ended. What it bought was sold once.'),
            );
          }}
        />
      ) : null}
    </KitDialog>
  );
}

function Confirm(props: { title: string; body: string; action: string; onCancel: () => void; onConfirm: () => void }) {
  const { t } = roomCopy.useCopy();
  return (
    <section role="alertdialog" aria-label={props.title} className="lt-refusal" data-refusal="refused" data-tone="warn">
      <p className="lt-refusal-title">{props.title}</p>
      <p className="lt-refusal-body">{props.body}</p>
      <div className="lt-actions">
        <Button tone="secondary" onClick={props.onCancel}>
          {t('Keep it')}
        </Button>
        <Button tone="primary" onClick={props.onConfirm}>
          {props.action}
        </Button>
      </div>
    </section>
  );
}

function Slots({ rule }: { rule: RecurringRule }) {
  const { t } = roomCopy.useCopy();
  if (rule.slots.length === 0) return <p className="lt-hint">{t('No buy has run.')}</p>;
  return (
    <table className="lt-table" aria-label={t('Buys')}>
      <thead>
        <tr>
          <th scope="col" data-align="end">
            {t('Buy')}
          </th>
          <th scope="col" data-align="end">
            {t('Amount')}
          </th>
          <th scope="col" data-align="end">
            {t('Spent')}
          </th>
          <th scope="col">{t('State')}</th>
        </tr>
      </thead>
      <tbody>
        {rule.slots.map((s) => (
          <tr key={s.slot}>
            <td data-align="end">{s.slot + 1}</td>
            <td data-align="end">
              {displayAmount(s.amount)} {rule.quoteAsset}
            </td>
            <td data-align="end">
              {displayAmount(s.spent)} {rule.quoteAsset}
            </td>
            <td>{t(OUTCOME_WORD[s.outcome] as 'Bought')}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function RecurringShare({ ruleId }: { ruleId: string }) {
  const { t } = roomCopy.useCopy();
  const api = useRoomApi();
  const read = useResource((signal) => api.recurringGet(ruleId, signal), `recurring-share:${ruleId}`);
  const [sheet, setSheet] = useState(false);
  if (read.resource.status === 'loading') return <p className="lt-hint">{t('Checking')}</p>;
  if (read.resource.status === 'failed') return <RefusalNote failure={read.resource.failure} retry={read.reload} />;
  const rule = read.resource.data;
  const { cost, value, profitPct } = rule.result;
  const lines: { label: string; value: string }[] = [
    { label: t('Basket'), value: basketLine(rule) },
    { label: t('Cost'), value: `${displayAmount(cost)} ${rule.quoteAsset}` },
    { label: t('Value'), value: value === null ? t('Not set') : `${displayAmount(value)} ${rule.quoteAsset}` },
  ];
  if (profitPct !== null) lines.push({ label: t('Profit'), value: `${displayAmount(profitPct)}%` });
  const text = [
    t('My recurring buy of {basket}', { basket: basketLine(rule) }),
    t('Cost {amount} {asset}', { amount: displayAmount(cost), asset: rule.quoteAsset }),
    value === null ? t('Value Not set') : t('Value {amount} {asset}', { amount: displayAmount(value), asset: rule.quoteAsset }),
    ...(profitPct === null ? [] : [t('Profit {pct}%', { pct: displayAmount(profitPct) })]),
  ].join('\n');
  return (
    <Section title={basketLine(rule)}>
      <section role="region" aria-label={t('Recurring buy result')} className="lt-stack">
        <KeyValue rows={lines} />
        {value === null ? <InfoNote>{t('Value is Not set while a coin in the basket has no price on the venue.')}</InfoNote> : null}
        <TestMark test={rule.venue.test} />
      </section>
      <div className="lt-actions">
        <Button tone="primary" onClick={() => setSheet(true)}>
          {t('Share')}
        </Button>
      </div>
      {sheet ? (
        <KitDialog
          title={t('Share your result')}
          description={t('Copy these words to share them. Nothing is sent from here.')}
          onClose={() => setSheet(false)}
        >
          <pre className="lt-pre-wrap" data-testid="recurring-share-text">
            {text}
          </pre>
          <Button tone="secondary" onClick={() => void navigator.clipboard?.writeText(text).catch(() => undefined)}>
            {t('Copy')}
          </Button>
        </KitDialog>
      ) : null}
    </Section>
  );
}
