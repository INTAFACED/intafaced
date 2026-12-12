import type { ReactNode } from 'react';
import { Fail, Figures, Key, Note, Skel } from '@intafaced/ui/app';
import { numberFormatter } from '@intafaced/i18n/display';
import { uiCopy, uiMessage } from '../../../shared/ui-copy';
import { isVerifyFirst, type ApiResult } from '../../../shared/api';
import type { Resource } from '../../../shared/resource';
import { displayAmount } from '../../../shared/money';
import { payCopy, payAuthoredMessage } from '../copy';
import type { Reputation } from '../schemas';
import { counterpartyCopy } from '../p2p-counterparty-copy';
import { p2pDepth } from '../personal/p2p-depth-copy';
import { makerSummary, splitDuration } from '../personal/p2p-model';

type Failed = Extract<ApiResult<unknown>, { ok: false }>;

export function AppFailure({ result, retry }: { result: Failed; retry?: () => void }) {
  const { requestedLocale } = payCopy.useCopy();
  const { t, languageFor, requestedLocale: uiLocale } = uiCopy.useCopy();
  const authored = payAuthoredMessage(result);
  const shown = authored === undefined ? result : { ...result, message: authored };
  if (isVerifyFirst(result))
    return (
      <div data-testid="failure" data-refusal="verify" data-code={result.code} role="status">
        <Note
          center
          tight
          disc="lock"
          name={t('verifyFirstTitle')}
          sub={t('verifyFirst')}
          keys={
            <Key variant="line" href="/verification">
              {t('verifyNow')}
            </Key>
          }
        />
      </div>
    );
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
