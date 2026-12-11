import { createContext, useContext, useId, useRef, type ReactNode } from 'react';
import { useLifetime } from '../../../shared/lifetime';
import { keyOf } from '../../../shared/object-key';
import type { ApiResult } from '../../../shared/api';
import { MoneyDisplay } from './presentation';
import { Button, StateBlock } from '@intafaced/ui/lit';
import { DateTime } from './ui/DateTime';
import { activeHalts, type PayoutState } from './model';
import { portalCopy } from './copy';
import { CopyReference } from './ui/CopyReference';
import { uiCopy } from './ui/copy';
import { NotLiveCard } from './chrome/NotLiveCard';
import { isNotLive, notLiveReason, refusalText, refusalTitle } from './refusal';
import type { AssetAmount, HaltScope, HaltStatus } from './schemas';

type Failed = Extract<ApiResult<unknown>, { ok: false }>;

type Once = { claim: (key: string, owner: string) => boolean; release: (key: string, owner: string) => void };
const RefusalOnce = createContext<Once | null>(null);
export function RefusalOnceProvider({ children }: { children: ReactNode }) {
  const owners = useRef(new Map<string, string>());
  const store = useRef<Once>({
    claim: (key, owner) => {
      const held = owners.current.get(key);
      if (held === undefined) owners.current.set(key, owner);
      return held === undefined || held === owner;
    },
    release: (key, owner) => {
      if (owners.current.get(key) === owner) owners.current.delete(key);
    },
  });
  return <RefusalOnce.Provider value={store.current}>{children}</RefusalOnce.Provider>;
}

export function useSaidOnce(key: string): () => boolean {
  const once = useContext(RefusalOnce);
  const id = useId();
  useLifetime(() => once?.release(key, id), `${keyOf(once)}|${key}|${id}`);
  return () => !once || once.claim(key, id);
}

export function PortalLoading({ rows = 3, label }: { rows?: number; label?: string }) {
  const { t } = portalCopy.useCopy();
  return <StateBlock kind="loading" rows={rows} label={label ?? t('loading')} />;
}

const NotLive = NotLiveCard;

export function PortalFailure({ result, retry, notLive }: { result: Failed; retry?: () => void; notLive?: string }) {
  const { t } = portalCopy.useCopy();
  const { t: u } = uiCopy.useCopy();
  const claim = useSaidOnce(`${refusalTitle(result)}|${refusalText(result)}`);
  if (isNotLive(result)) return <NotLive reason={notLive ?? notLiveReason(result)} />;
  if (!claim()) return null;
  return (
    <div data-testid="failure" className="lt-refusal" role={result.reason === 'uncertain' ? 'alert' : 'status'}>
      <h3>{refusalTitle(result)}</h3>
      <p>{refusalText(result)}</p>
      {result.requestId && (
        <p className="lt-muted">
          {u('reference')} <CopyReference value={result.requestId} what={u('reference')} />
        </p>
      )}
      {result.reason === 'unauthorized' ? (
        <a
          className="lt-link"
          href={`/login?redirect=${encodeURIComponent(typeof location === 'undefined' ? '/pay/merchant' : location.pathname + location.search)}`}
        >
          {t('signIn')}
        </a>
      ) : (
        retry &&
        result.reason !== 'uncertain' &&
        result.reason !== 'forbidden' && (
          <Button tone="secondary" onClick={retry}>
            {t('tryAgain')}
          </Button>
        )
      )}
    </div>
  );
}

export function MoneyLines({ items, emptyLabel }: { items: readonly AssetAmount[]; emptyLabel?: string }) {
  const { t } = portalCopy.useCopy();
  if (items.length === 0)
    return (
      <span className="lt-muted" title={emptyLabel ?? t('noPaymentsInPeriod')}>
        —
      </span>
    );
  return (
    <span className="pp-lines">
      {items.map((item) => (
        <span key={item.assetCode}>
          <MoneyDisplay value={item.amount} asset={item.assetCode} unit={item.assetCode} />
        </span>
      ))}
    </span>
  );
}
export function Money({ value, asset }: { value: string; asset: string }) {
  return (
    <span className="numeric pp-money">
      <MoneyDisplay value={value} asset={asset} unit={asset} />
    </span>
  );
}

export function SelectField({
  label,
  value,
  onChange,
  options,
  hint,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: ReadonlyArray<readonly [string, string]>;
  hint?: string;
  disabled?: boolean;
}) {
  return (
    <label className="field pp-select">
      <span>{label}</span>
      <select value={value} onChange={(event) => onChange(event.target.value)} disabled={disabled}>
        {options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
      {hint && <small>{hint}</small>}
    </label>
  );
}

export function Facts({ items }: { items: ReadonlyArray<readonly [string, ReactNode]> }) {
  return (
    <dl data-testid="pp-facts" className="pp-facts">
      {items.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Gate<T>({
  resource,
  retry,
  rows,
  children,
}: {
  resource: import('../../../shared/resource').Resource<T>;
  retry: () => void;
  rows?: number;
  children: (data: T) => ReactNode;
}) {
  if (resource.status === 'loading') return <PortalLoading rows={rows} />;
  if (resource.status === 'failed') return <PortalFailure result={resource.failure} retry={retry} />;
  return <>{children(resource.data)}</>;
}

export function NotConfigured({ children }: { children?: ReactNode }) {
  const { t } = portalCopy.useCopy();
  return <span className="pp-notconf">{children ?? t('notConfigured')}</span>;
}

export function HaltBanner({
  resource,
  scopes,
}: {
  resource: import('../../../shared/resource').Resource<HaltStatus>;
  scopes: readonly HaltScope[];
}) {
  const { t } = portalCopy.useCopy();
  if (resource.status === 'loading') return null;
  if (resource.status === 'failed')
    return (
      <p className="pp-callout pp-callout--warn" role="alert">
        {t('haltCheckFailed', { ops: scopes.map((s) => t(`haltOpName_${s}` as 'haltOpName_intake')).join(t('haltOr')) })}
      </p>
    );
  const { unreadable, halts } = activeHalts(resource.data, scopes);
  if (unreadable)
    return (
      <p className="pp-callout pp-callout--warn" role="alert">
        {t('haltUnreadable')}
      </p>
    );
  if (halts.length === 0) return null;
  return (
    <div className="pp-callout pp-callout--warn" role="alert">
      {halts.map((h) => {
        const where =
          h.level === 'merchant' ? t('haltYours') : h.level === 'rail' ? t('haltRail', { rail: h.railId ?? '' }) : t('haltGlobal');
        return (
          <p key={`${h.scope}:${h.level}:${h.railId ?? ''}`}>
            <strong>{t(`haltOp_${h.scope}` as 'haltOp_intake')}</strong> {where}{' '}
            {h.changedAt ? (
              <>
                {t('haltSince')} <DateTime value={h.changedAt} />.{' '}
              </>
            ) : null}
            {t('haltEffect')}
          </p>
        );
      })}
    </div>
  );
}

export type { PayoutState };
