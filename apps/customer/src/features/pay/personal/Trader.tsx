import { useState } from 'react';
import { keyOf } from '../../../shared/object-key';
import { useResource } from '../../../shared/resource';
import type { ApiResult } from '../../../shared/api';
import type { PersonalPayApi } from '../pay-api';
import { id, type Reputation } from '../schemas';
import { p2pDepth } from './p2p-depth-copy';
import { makerSummary, splitDuration } from './p2p-model';
import { numberFormatter } from '@intafaced/i18n/display';

const MAX_TRADERS = 24;

export type TraderRecords = Record<string, ApiResult<Reputation> | null>;

export function useTraders(pay: PersonalPayApi, makerIds: readonly string[]): TraderRecords {
  const valid = [...new Set(makerIds.filter((value) => id.safeParse(value).success).map((value) => value.toLowerCase()))].sort();
  const key = valid.slice(0, MAX_TRADERS).join(',');
  const notAsked = Object.fromEntries(
    [...makerIds.map((value) => value.toLowerCase()).filter((value) => !valid.slice(0, MAX_TRADERS).includes(value))].map((value) => [
      value,
      null,
    ]),
  );
  const [records, setRecords] = useState<TraderRecords>({});
  useResource(
    async (signal) => {
      await Promise.all(
        (key ? key.split(',') : []).map((makerId) =>
          pay.reputation(makerId, signal).then((result) => {
            if (!signal.aborted) setRecords((previous) => ({ ...previous, [makerId]: result }));
          }),
        ),
      );
      return { ok: true, data: null };
    },
    `pay:traders:${keyOf(pay)}:${key}`,
  );
  return { ...notAsked, ...records };
}

export function TraderName({ record }: { record: ApiResult<Reputation> | null | undefined }) {
  const { t } = p2pDepth.useCopy();
  if (record === undefined) return <span aria-busy="true" />;
  const handle = record?.ok ? record.data.handle : null;
  if (handle) return <span lang="zxx">{`@${handle}`}</span>;
  if (record?.ok && record.data.profile?.status === 'absent')
    return (
      <span>
        <span aria-hidden="true">—</span> <small className="lt-hint">{t('traderNoHandle')}</small>
      </span>
    );
  return <span>{t('traderUnnamed')}</span>;
}

export function TraderSummary({ record, plain = false }: { record: ApiResult<Reputation> | null | undefined; plain?: boolean }) {
  const { t, requestedLocale } = p2pDepth.useCopy();
  const hint = plain ? undefined : 'lt-hint';
  if (!record) return null;
  if (!record.ok) return <span className={hint}>{t('traderRecordOff')}</span>;
  const summary = makerSummary(record.data);
  if (summary.kind === 'new') return <span className={hint}>{t('traderNew')}</span>;
  const n = numberFormatter({ maximumFractionDigits: 0 }, requestedLocale).format(summary.orders);
  const orders = t(new Intl.PluralRules(requestedLocale).select(summary.orders) === 'one' ? 'traderOrdersOne' : 'traderOrdersMany', { n });
  if (summary.kind === 'unfinished') return <span className={hint}>{t('traderRecordOpen', { orders })}</span>;
  const rate = numberFormatter({ style: 'percent', maximumFractionDigits: 1 }, requestedLocale).format(summary.completionRate);
  if (summary.releaseSecs === null) return <span className={hint}>{t('traderRecord', { orders, rate })}</span>;
  const parts = splitDuration(summary.releaseSecs);
  const time =
    parts.unit === 'seconds'
      ? t('durSeconds', { s: parts.major })
      : parts.unit === 'minutes'
        ? t('durMinutes', { m: parts.major })
        : t('durHours', { h: parts.major, m: parts.minor ?? 0 });
  return <span className={hint}>{t('traderRecordRelease', { orders, rate, time })}</span>;
}
