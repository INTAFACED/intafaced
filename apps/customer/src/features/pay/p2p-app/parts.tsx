/*
 * The Person-to-person screens' own parts in the APP design system (packages/ui/src/app), for what the system's parts
 * do not cover: a read's waiting, failed and empty states with the service's own words, an exact amount that copies in
 * full, label and value lines, and a seller's record as figures.
 */
import type { ReactNode } from 'react';
import { Fail, Figures, Key, Note, Skel } from '@intafaced/ui/app';
import { numberFormatter } from '@intafaced/i18n/display';
import { uiCopy, uiMessage } from '../../../shared/ui-copy';
import { isVerifyFirst, type ApiResult } from '../../../shared/api';
import { VerifyFirstNote } from '../../../shared/verify-first';
import type { Resource } from '../../../shared/resource';
import { displayAmount } from '../../../shared/money';
import { payCopy, payAuthoredMessage } from '../copy';
import type { Reputation } from '../schemas';
import { counterpartyCopy } from '../p2p-counterparty-copy';
import { p2pDepth } from '../personal/p2p-depth-copy';
import { makerSummary, splitDuration } from '../personal/p2p-model';

type Failed = Extract<ApiResult<unknown>, { ok: false }>;

/** A refused or failed read or action: the service's reason and words, and one way on (sign in, or try again). */
export function AppFailure({ result, retry }: { result: Failed; retry?: () => void }) {
  const { requestedLocale } = payCopy.useCopy();
  const { t, languageFor, requestedLocale: uiLocale } = uiCopy.useCopy();
  const authored = payAuthoredMessage(result);
  const shown = authored === undefined ? result : { ...result, message: authored };
  if (isVerifyFirst(result)) return <VerifyFirstNote code={result.code} />;
  return (
    <div lang={authored === undefined ? 'und' : requestedLocale} data-refusal={shown.reason === 'uncertain' ? 'unreachable' : 'refused'}>
      <Fail
        name={t(shown.reason)}
        sub={
          <span lang={shown.messageCopy ? languageFor(shown.messageCopy.key) : undefined}>
            {shown.messageCopy ? uiMessage(shown.messageCopy, uiLocale) : shown.message}
          </span>
        }
        action={
          shown.reason === 'unauthorized' ? (
            <Key variant="line" href={`/login?redirect=${encodeURIComponent(location.pathname + location.search)}`}>
              {t('signIn')}
            </Key>
          ) : retry && shown.reason !== 'uncertain' ? (
            <Key variant="line" onClick={retry}>
              {t('retry')}
            </Key>
          ) : undefined
        }
      />
    </div>
  );
}

/** A read's three states in the APP look: rows held while it loads, its failure with a retry, or one empty note. */
export function AppState<T>({
  resource,
  retry,
  empty,
  rows = 3,
  children,
}: {
  resource: Resource<T>;
  retry: () => void;
  empty?: string;
  rows?: number;
  children: (data: T) => ReactNode;
}) {
  if (resource.status === 'loading') return <Skel rows={rows} label={uiCopy.t('loading')} />;
  if (resource.status === 'failed') return <AppFailure result={resource.failure} retry={retry} />;
  if (Array.isArray(resource.data) && !resource.data.length && empty)
    return <Note center tight name={empty} sub={payCopy.t('refreshWhenActivityIsAvailableForThis')} />;
  return <>{children(resource.data)}</>;
}

/** An exact amount: shown grouped, copied in full. */
export function ExactAmount({ value, unit }: { value: string; unit: string }) {
  const displayed = displayAmount(value);
  return (
    <span className="app-num">
      <span
        lang="zxx"
        data-exact-amount={value}
        onCopy={(event) => {
          const selection = window.getSelection();
          if (!selection || selection.rangeCount !== 1 || selection.toString() !== displayed) return;
          event.clipboardData.setData('text/plain', value);
          event.preventDefault();
        }}
      >
        {displayed}
      </span>{' '}
      <span lang="zxx" className="app-t2">
        {unit}
      </span>
    </span>
  );
}

/** Label and value lines in a sunk box, as the service returned them. */
export function DetailLines({ values }: { values: [string, ReactNode, string?][] }) {
  return (
    <div className="app-box">
      <dl className="app-lines" data-testid="pay-details">
        {values.map(([label, value, labelLanguage]) => (
          <div key={label}>
            <dt lang={labelLanguage}>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** A seller's record as three figures: orders, completion rate and average release, from svc-p2p's reputation record. */
export function SellerFigures({ record }: { record: ApiResult<Reputation> | null | undefined }) {
  const depth = p2pDepth.useCopy();
  const { t, requestedLocale } = counterpartyCopy.useCopy();
  if (!record || !record.ok) return null;
  const summary = makerSummary(record.data);
  const count = numberFormatter({ maximumFractionDigits: 0 }, requestedLocale);
  const orders = summary.kind === 'new' ? 0 : summary.orders;
  const ordersText = depth.t(new Intl.PluralRules(requestedLocale).select(orders) === 'one' ? 'traderOrdersOne' : 'traderOrdersMany', {
    n: count.format(orders),
  });
  const rate =
    summary.kind === 'record'
      ? numberFormatter({ style: 'percent', maximumFractionDigits: 1 }, requestedLocale).format(summary.completionRate)
      : '—';
  const release = (() => {
    if (summary.kind !== 'record' || summary.releaseSecs === null) return '—';
    const parts = splitDuration(summary.releaseSecs);
    return parts.unit === 'seconds'
      ? depth.t('durSeconds', { s: parts.major })
      : parts.unit === 'minutes'
        ? depth.t('durMinutes', { m: parts.major })
        : depth.t('durHours', { h: parts.major, m: parts.minor ?? 0 });
  })();
  return (
    <div className="app-box">
      <Figures
        label={depth.t('traderRecordLabel')}
        items={[
          { label: depth.t('traderRecordLabel'), value: ordersText },
          { label: t('completion'), value: rate },
          { label: t('average'), value: release },
        ]}
      />
    </div>
  );
}
