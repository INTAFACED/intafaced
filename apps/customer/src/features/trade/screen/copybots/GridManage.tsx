import { useState } from 'react';
import { Button, Field, Select, Switch } from '@intafaced/ui/lit';
import { DecimalInput, Dialog } from '@intafaced/ui/lit/templates';
import { displayAmount } from '../../../../shared/money';
import type { ApiResult } from '../../../../shared/api';
import { useWhenSet } from '../../../../shared/outside';
import { held, useResource } from '../../../../shared/resource';
import { keyOf } from '../../../../shared/resource-key';
import type { GridBot, RoomApi } from './api';
import { roomCopy } from './copy';
import { type Failure, newRequestKey } from './guard';
import { InfoNote, RefusalNote } from './parts';

function useCall() {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  async function call<T>(send: () => Promise<ApiResult<T>>): Promise<ApiResult<T> | null> {
    if (busy) return null;
    setBusy(true);
    setFailure(null);
    const result = await send();
    setBusy(false);
    if (!result.ok) setFailure(result);
    return result;
  }
  return { busy, failure, setFailure, call };
}

export function GridTopUp({ bot, api, onDone }: { bot: GridBot; api: RoomApi; onDone: () => void }) {
  const { t } = roomCopy.useCopy();
  const [open, setOpen] = useState(false);
  const [asset, setAsset] = useState(bot.quoteAsset);
  const [amount, setAmount] = useState('');
  const [requestId, setRequestId] = useState(() => newRequestKey('topup'));
  const { busy, failure, setFailure, call } = useCall();
  const [done, setDone] = useState<{ amount: string; investment: string } | null>(null);
  const [free, setFree] = useState<string | null>(null);
  const [freeRead, setFreeRead] = useState(0);
  const freeAnswer = useResource<string | null>(
    async (signal) => {
      if (!open) return held<string | null>();
      const r = await api.gridTopUpFree(bot.botId, signal);
      return { ok: true as const, data: r.ok ? r.data.free : null };
    },
    open ? keyOf(api, bot.botId, freeRead) : 'closed',
  );
  useWhenSet(freeAnswer.resource.status === 'ready' ? freeAnswer.resource : null, (answer) => setFree(answer.data));

  const reset = () => {
    setAsset(bot.quoteAsset);
    setAmount('');
    setRequestId(newRequestKey('topup'));
    setFailure(null);
    setDone(null);
    setFree(null);
  };

  async function send() {
    const result = await call(() => api.gridTopUp({ botId: bot.botId, requestId, asset, amount }));
    if (!result) return;
    setFreeRead((n) => n + 1);
    if (result.ok) {
      setDone({ amount: result.data.amount, investment: result.data.investmentAfter });
      setRequestId(newRequestKey('topup'));
      onDone();
    } else if (result.reason !== 'uncertain') setRequestId(newRequestKey('topup'));
  }

  return (
    <>
      <Button onClick={() => setOpen(true)}>{t('Top up')}</Button>
      {open ? (
        <Dialog
          title={t('Top up this grid')}
          closeLabel={t('Close')}
          onClose={() => {
            setOpen(false);
            reset();
          }}
        >
          <div className="lt-stack">
            <p className="lt-hint">
              {t(
                'The bot may use more of your free {asset}: its investment rises by the amount and its levels are planned again. Nothing is moved.',
                {
                  asset: bot.quoteAsset,
                },
              )}
            </p>
            <Select
              label={t('Asset')}
              value={asset}
              onChange={setAsset}
              disabled={busy}
              options={[
                { value: bot.quoteAsset, label: bot.quoteAsset },
                { value: bot.baseAsset, label: bot.baseAsset },
              ]}
            />
            <DecimalInput label={t('Amount')} value={amount} onValueChange={setAmount} precision={8} unit={asset} disabled={busy} />
            <p className="cb-note-body">
              {t('Investment now: {amount} {asset}', { amount: displayAmount(bot.investment), asset: bot.quoteAsset })}
            </p>
            <p className="cb-note-body" data-testid="grid-topup-free">
              {free === null
                ? t('Free to add: Checking')
                : t('Free to add: {amount} {asset}', { amount: displayAmount(free), asset: bot.quoteAsset })}
            </p>
            <Button tone="primary" disabled={busy} onClick={() => void send()}>
              {t('Top up')}
            </Button>
            {done ? (
              <p role="status" className="cb-note-body">
                {t('Topped up by {amount} {asset}. The investment is now {investment} {asset}.', {
                  amount: displayAmount(done.amount),
                  investment: displayAmount(done.investment),
                  asset: bot.quoteAsset,
                })}
              </p>
            ) : null}
            {failure ? <RefusalNote failure={failure} /> : null}
            {failure?.code === 'trade.bots_grid_topup_exceeds_free' && free !== null ? (
              <p className="cb-note-body" data-testid="grid-topup-over">
                {t('The most you can add now is {amount} {asset}.', { amount: displayAmount(free), asset: bot.quoteAsset })}
              </p>
            ) : null}
          </div>
        </Dialog>
      ) : null}
    </>
  );
}

export function GridSettings({ bot, api }: { bot: GridBot; api: RoomApi }) {
  const { t } = roomCopy.useCopy();
  const [editing, setEditing] = useState(false);
  const [trailing, setTrailing] = useState(false);
  const [shiftLimit, setShiftLimit] = useState('');
  const [minCount, setMinCount] = useState('');
  const { busy, failure, call } = useCall();

  async function save() {
    const min = minCount.trim();
    const result = await call(() =>
      api.gridModify({ botId: bot.botId, trailing, shiftLimitPercent: shiftLimit, minGridCount: min === '' ? null : Number(min) }),
    );
    if (result?.ok) setEditing(false);
  }

  if (!editing) {
    return <Button onClick={() => setEditing(true)}>{t('Change')}</Button>;
  }
  return (
    <section aria-label={t('Grid settings')} className="lt-stack">
      <label className="cb-selectfield">
        <span className="cb-label">{t('Trailing')}</span>
        <Switch checked={trailing} onChange={setTrailing} label={t('Trailing')} disabled={busy} />
      </label>
      <DecimalInput label={t('Shift limit, %')} value={shiftLimit} onValueChange={setShiftLimit} precision={2} disabled={busy} />
      <Field label={t('Minimum grid count')} value={minCount} onChange={(e) => setMinCount(e.target.value)} disabled={busy} />
      <p className="cb-note-body">{t('Grid count note', { count: String(bot.gridCount) })}</p>
      <div className="lt-actions">
        <Button tone="primary" disabled={busy} onClick={() => void save()}>
          {t('Save')}
        </Button>
        <Button disabled={busy} onClick={() => setEditing(false)}>
          {t('Cancel')}
        </Button>
      </div>
      {failure ? <RefusalNote failure={failure} /> : null}
    </section>
  );
}

export function GridExits({ bot, api, onDone }: { bot: GridBot; api: RoomApi; onDone: () => void }) {
  const { t } = roomCopy.useCopy();
  const [editing, setEditing] = useState(false);
  const [below, setBelow] = useState(bot.exits?.stopBelow ?? '');
  const [above, setAbove] = useState(bot.exits?.stopAbove ?? '');
  const { busy, failure, call } = useCall();
  const [saved, setSaved] = useState(false);

  async function save() {
    if (busy) return;
    setSaved(false);
    const result = await call(() => api.gridSetExits({ botId: bot.botId, stopBelow: below, stopAbove: above }));
    if (result?.ok) {
      setSaved(true);
      onDone();
    }
  }

  if (!editing) {
    return <Button onClick={() => setEditing(true)}>{t('Exits')}</Button>;
  }
  return (
    <section aria-label={t('Exits')} className="lt-stack">
      <DecimalInput
        label={t('Stop when the price falls to')}
        value={below}
        onValueChange={setBelow}
        precision={8}
        unit={bot.quoteAsset}
        disabled={busy}
      />
      <DecimalInput
        label={t('Stop when the price rises to')}
        value={above}
        onValueChange={setAbove}
        precision={8}
        unit={bot.quoteAsset}
        disabled={busy}
      />
      <Field label={t('RSI exit')} value={t('Not set')} readOnly disabled />
      <InfoNote>{t('No RSI source is connected, so an RSI exit can’t be saved.')}</InfoNote>
      <div className="lt-actions">
        <Button tone="primary" disabled={busy} onClick={() => void save()}>
          {t('Save exits')}
        </Button>
        <Button disabled={busy} onClick={() => setEditing(false)}>
          {t('Close')}
        </Button>
      </div>
      {saved ? (
        <p role="status" className="cb-note-body">
          {t('Exits saved. The bot stops once the price reaches one.')}
        </p>
      ) : null}
      {failure ? <RefusalNote failure={failure} /> : null}
    </section>
  );
}

export function GridIdleYield({ bot, api }: { bot: GridBot; api: RoomApi }) {
  const { t } = roomCopy.useCopy();
  const { busy, failure, call } = useCall();
  const turnOn = () => call(() => api.gridSetIdleYield({ botId: bot.botId, on: true }));

  return (
    <section aria-label={t('Idle funds')} className="lt-stack">
      <label className="cb-selectfield">
        <span className="cb-label">{t('Earn on idle funds')}</span>
        <Switch checked={false} onChange={(next) => (next ? void turnOn() : undefined)} label={t('Earn on idle funds')} disabled={busy} />
      </label>
      {failure ? <RefusalNote failure={failure} /> : null}
    </section>
  );
}
