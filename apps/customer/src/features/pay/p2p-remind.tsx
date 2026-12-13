import { useReducer, useState } from 'react';
import { useTimeout } from '../../shared/outside';
import type { ApiResult } from '../../shared/api';
import { PayFailure } from './volt/parts';
import { Button } from '@intafaced/ui/lit';
import { formatDateTime } from './portal/ui/format';
import type { PersonalPayApi } from './pay-api';
import { remindCopy } from './p2p-remind-copy';
import type { Trade, TradeReminders } from './schemas';

export function RemindSeller({ trade, pay, onSent }: { trade: Trade; pay: PersonalPayApi; onSent: () => void }) {
  const { t, requestedLocale } = remindCopy.useCopy();
  const [failure, setFailure] = useState<Extract<ApiResult<unknown>, { ok: false }> | null>(null);
  const [sending, setSending] = useState(false);
  const [answered, setAnswered] = useState<TradeReminders | null>(null);
  const [read, setRead] = useState(trade.reminders);
  if (read !== trade.reminders) {
    setRead(trade.reminders);
    setAnswered(null);
  }
  const [, tick] = useReducer((n: number) => n + 1, 0);
  const now = Date.now();
  const reminders = answered ?? trade.reminders ?? null;
  const nextAt = reminders?.nextAt ? Date.parse(reminders.nextAt) : null;
  useTimeout(tick, nextAt === null || nextAt <= now ? null : Math.min(nextAt - now + 50, 2 ** 31 - 1), nextAt);
  const time = (iso: string) => formatDateTime(iso, requestedLocale)?.short ?? iso;
  const open = reminders !== null && nextAt !== null && nextAt <= now;
  const note =
    reminders === null
      ? t('remindUnread')
      : reminders.max === null
        ? t('remindUnset')
        : nextAt === null
          ? t('remindSpent', { max: String(reminders.max) })
          : open
            ? t('remindWhy')
            : t('remindFrom', { time: time(reminders.nextAt!) });
  const refusal = failure ? refusalText(t, failure, time) : null;
  return (
    <div className="lt-stack" data-testid="order-remind">
      <Button
        tone="secondary"
        disabled={!open || sending}
        onClick={async () => {
          setSending(true);
          setFailure(null);
          const result = await pay.remindSeller(trade.id);
          setSending(false);
          if (!result.ok) {
            setFailure(result);
            return;
          }
          setAnswered(result.data);
          onSent();
        }}
      >
        {t('remind')}
      </Button>
      <p className="lt-muted">{note}</p>
      {reminders?.lastAt ? <p className="lt-muted">{t('sentToSeller', { time: time(reminders.lastAt) })}</p> : null}
      {refusal ? (
        <p data-testid="failure" className="lt-refusal" role="status">
          {refusal}
        </p>
      ) : failure ? (
        <PayFailure result={failure} />
      ) : null}
    </div>
  );
}

function refusalText(
  t: ReturnType<typeof remindCopy.useCopy>['t'],
  failure: Extract<ApiResult<unknown>, { ok: false }>,
  time: (iso: string) => string,
): string | null {
  const limit = failure.p2pLimit;
  if (failure.code === 'p2p.remind_too_early') return limit?.until ? t('remindFrom', { time: time(limit.until) }) : t('remindEarly');
  if (failure.code === 'p2p.remind_rate_limited') return limit?.cap ? t('remindSpent', { max: limit.cap }) : t('remindSpentPlain');
  if (failure.code === 'p2p.config_unset') return t('remindUnset');
  return null;
}

export function SellerReminder({ reminders }: { reminders: TradeReminders | null | undefined }) {
  const { t, requestedLocale } = remindCopy.useCopy();
  if (!reminders?.lastAt) return null;
  return (
    <p className="lt-muted" role="status" data-testid="order-reminder">
      {t('sellerReminded', { time: formatDateTime(reminders.lastAt, requestedLocale)?.short ?? reminders.lastAt })}
    </p>
  );
}
