import { useState } from 'react';
import type { ProcedureOutput } from '@intafaced/contracts/procedure';
import {
  MINING_CONNECTION,
  MINING_MINER_SECRET_ISSUE,
  MINING_MINER_SECRET_STATUS,
  MINING_OVERVIEW,
  MINING_PROBE,
} from '@intafaced/contracts/mining-procedures';
import { useApi } from '../session';
import { useResource } from '../../shared/resource';
import { useMounted, useTimeout } from '../../shared/outside';
import { Button, EmptyState, Failure, Field, Loading, Panel } from '../../shared/ui';
import { miningPoolCopy } from './mining-pool-copy';
import { isPlaceholderAddress, shortReference } from '../../shared/reference';
import type { ApiResult } from '../../shared/api';
import type { Resource } from '../../shared/resource';
import { CONNECTION_UNSET } from './mining-pool-codes';

export type PoolOverview = ProcedureOutput<typeof MINING_OVERVIEW>;
export type PoolConnection = ProcedureOutput<typeof MINING_CONNECTION>;
export type MinerSecretStatus = ProcedureOutput<typeof MINING_MINER_SECRET_STATUS>;
export type IssuedMinerSecret = ProcedureOutput<typeof MINING_MINER_SECRET_ISSUE>;
export type PoolProbe = ProcedureOutput<typeof MINING_PROBE>;

type Read<T> = { resource: Resource<T>; reload: () => void };
type Failed = Extract<ApiResult<unknown>, { ok: false }>;

export function workerNameFor(pattern: string | null, rig: string): string | null {
  if (pattern === null) return null;
  if (!pattern.includes('{worker}')) return pattern;
  return rig ? pattern.split('{worker}').join(rig) : null;
}

export function useMiningPool() {
  const api = useApi();
  const overview = useResource((signal) => api.call(MINING_OVERVIEW, undefined, { signal }), 'mining-overview');
  const connection = useResource((signal) => api.call(MINING_CONNECTION, undefined, { signal }), 'mining-connection');
  const secret = useResource((signal) => api.call(MINING_MINER_SECRET_STATUS, undefined, { signal }), 'mining-miner-secret');
  const issue = () => api.call(MINING_MINER_SECRET_ISSUE, undefined, { accept: (issued) => issued.secret.length > 0 });
  return { overview, connection, secret, issue };
}

export function PoolConnectView({ read }: { read: Read<PoolConnection> }) {
  const { t } = miningPoolCopy.useCopy();
  const [rig, setRig] = useState('');
  const { resource } = read;
  return (
    <Panel title={t('connectTitle')} aria-label={t('connectTitle')}>
      {resource.status === 'loading' ? (
        <Loading />
      ) : resource.status === 'failed' ? (
        resource.failure.code === CONNECTION_UNSET ? (
          <div role="alert" data-testid="mining-connection-unset" data-code={CONNECTION_UNSET}>
            <EmptyState title={t('connectionUnsetTitle')}>{t('connectionUnsetBody')}</EmptyState>
          </div>
        ) : (
          <Failure result={resource.failure} retry={read.reload} />
        )
      ) : (
        <>
          <dl>
            <CopyLine
              id="mining-pool-address"
              label={t('poolAddress')}
              copyLabel={t('copyPoolAddress')}
              value={`${resource.data.host}:${resource.data.port}`}
              shown={isPlaceholderAddress(resource.data.host) ? t('testAddress') : undefined}
            />
            <CopyLine
              id="mining-account-id"
              label={t('accountId')}
              copyLabel={t('copyAccountId')}
              value={resource.data.accountId}
              shown={shortReference(resource.data.accountId)}
            />
            {resource.data.secureUrl === null ? null : (
              <CopyLine
                id="mining-secure-address"
                label={t('secureAddress')}
                copyLabel={t('copySecureAddress')}
                value={resource.data.secureUrl}
                shown={isPlaceholderAddress(resource.data.secureUrl) ? t('testAddress') : undefined}
              />
            )}
            <CopyLine
              id="mining-worker-name"
              label={t('workerName')}
              copyLabel={t('copyWorkerName')}
              value={workerNameFor(resource.data.workerNamePattern, rig)}
              empty={resource.data.workerNamePattern === null ? t('notSet') : t('workerNameNeedsRig')}
            />
          </dl>
          <Field
            label={t('rigName')}
            hint={t('rigNameHint')}
            value={rig}
            maxLength={64}
            onChange={(event) => setRig(event.target.value.replace(/[^A-Za-z0-9_-]/g, ''))}
          />
          <p className="lt-muted">{t('accountIdNote')}</p>
        </>
      )}
    </Panel>
  );
}

export function useCopyValue(value: string | null) {
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle');
  const [copies, setCopies] = useState(0);
  useTimeout(() => setState('idle'), state === 'idle' ? null : 2000, copies);
  async function copy() {
    if (value === null) return;
    try {
      await navigator.clipboard.writeText(value);
      setState('done');
    } catch {
      setState('failed');
    }
    setCopies((n) => n + 1);
  }
  return { state, copy };
}

function CopyLine({
  id,
  label,
  copyLabel,
  value,
  shown,
  empty,
}: {
  id: string;
  label: string;
  copyLabel: string;
  value: string | null;
  shown?: string;
  empty?: string;
}) {
  const { t } = miningPoolCopy.useCopy();
  const { state, copy } = useCopyValue(value);
  return (
    <div>
      <dt>{label}</dt>
      <dd>
        <code data-testid={id} lang="und" dir="ltr" title={shown && value ? value : undefined}>
          {value === null ? (empty ?? t('notSet')) : (shown ?? value)}
        </code>{' '}
        <Button variant="secondary" aria-label={copyLabel} disabled={value === null} onClick={() => void copy()}>
          {state === 'done' ? t('copied') : copyLabel}
        </Button>
        <span role="status" className="lt-muted">
          {state === 'done' ? t('copied') : state === 'failed' ? t('copyFailed') : ''}
        </span>
      </dd>
    </div>
  );
}

export type ProbeState =
  | { status: 'idle' }
  | { status: 'busy'; last: PoolProbe | null }
  | { status: 'done'; probe: PoolProbe }
  | { status: 'failed'; failure: Failed; last: PoolProbe | null };

export type Probe = { state: ProbeState; press: () => void };

export function usePoolProbe(): Probe {
  const api = useApi();
  const [state, setState] = useState<ProbeState>({ status: 'idle' });
  const mounted = useMounted(true);
  async function press() {
    const last = state.status === 'done' ? state.probe : state.status === 'idle' ? null : state.last;
    setState({ status: 'busy', last });
    const result = await api.call(MINING_PROBE, undefined);
    if (!mounted.current) return;
    setState(result.ok ? { status: 'done', probe: result.data } : { status: 'failed', failure: result, last });
  }
  return { state, press: () => void press() };
}
