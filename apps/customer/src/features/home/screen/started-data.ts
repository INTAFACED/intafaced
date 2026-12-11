import { useCallback, useMemo, useState } from 'react';
import { useWhenSet } from '../../../shared/outside';
import { startedPasskeysSchema } from '@intafaced/contracts/started-checklist-reads';
import { IDENTITY_WEBAUTHN_LIST } from '@intafaced/contracts/identity-webauthn-procedures';
import type { ZodType } from 'zod';
import { NOTIFY_ALERTS } from '@intafaced/contracts/notify-notify-procedures';
import type { ProcedureInput, ProcedureOutput } from '@intafaced/contracts/procedure';
import { useSession } from '../../session';
import { venueApi } from '../../trade';
import { authoredRefusal, callAs, isVerifyFirst, type ApiResult, type AppProcedure } from '../../../shared/api';
import type { UiMessage } from '../../../shared/ui-copy';
import { useResource, type Resource } from '../../../shared/resource';
import {
  alertStatus,
  buildSteps,
  depositStatus,
  progress,
  readDismissed,
  readLastOpen,
  securityStatus,
  tradeStatus,
  writeDismissed,
  writeLastOpen,
  type EverRead,
  type Step,
  type StepStatus,
  type VenueAccounts,
  type VenueTrades,
} from './started';
import { tradingAccounts } from './trading-accounts';
import { BANK_ACTIVITY_LIST, type ACTIVITY_KINDS } from '@intafaced/contracts/bank-activity-procedures';

type ActivityKind = (typeof ACTIVITY_KINDS)[number];

const notVerified = (failure: { code?: string; status?: number; message?: string; messageCopy?: UiMessage }): boolean =>
  failure.code === 'tier.insufficient' ||
  isVerifyFirst(failure) ||
  (failure.status === 403 && /^Verification tier "/.test(failure.message ?? ''));

const EVER_PAGES = 10;

function useProbe<R extends AppProcedure, T>(
  enabled: boolean,
  name: string,
  record: R,
  input: ProcedureInput<R>,
  schema: ZodType<T>,
): Resource<T> {
  const { api, userId } = useSession();
  return useResource(
    (signal) =>
      enabled && userId
        ? callAs(api, record, input, schema, { signal })
        : Promise.resolve(authoredRefusal('aborted', { key: 'beforeDispatch' })),
    `started-${name}:${userId}:${enabled}`,
  ).resource;
}

function useRecordProbe<R extends AppProcedure>(
  enabled: boolean,
  name: string,
  record: R,
  input: ProcedureInput<R>,
): Resource<ProcedureOutput<R>> {
  const { api, userId } = useSession();
  return useResource(
    (signal) =>
      enabled && userId ? api.call(record, input, { signal }) : Promise.resolve(authoredRefusal('aborted', { key: 'beforeDispatch' })),
    `started-${name}:${userId}:${enabled}`,
  ).resource;
}

function useEver(enabled: boolean, name: string, filter: { kind: readonly ActivityKind[] }): Resource<{ found: boolean }> {
  const { api, userId } = useSession();
  return useResource(async (signal): Promise<ApiResult<{ found: boolean }>> => {
    if (!enabled || !userId) return authoredRefusal('aborted', { key: 'beforeDispatch' });
    let cursor: string | undefined;
    for (let page = 0; page < EVER_PAGES; page++) {
      const result = await api.call(
        BANK_ACTIVITY_LIST,
        { ...filter, kind: [...filter.kind], limit: 1, ...(cursor ? { cursor } : {}) },
        {
          signal,
        },
      );
      if (!result.ok) return result;
      if (result.data.items.length > 0) return { ok: true, data: { found: true } };
      if (!result.data.nextCursor) return { ok: true, data: { found: false } };
      cursor = result.data.nextCursor;
    }
    return authoredRefusal('error', { key: 'loadFailed' });
  }, `started-${name}:${userId}:${enabled}`).resource;
}

function useVenueAccounts(enabled: boolean): { accounts: VenueAccounts; trades: VenueTrades } {
  const { api, userId } = useSession();
  const { resource } = useResource(async (signal): Promise<ApiResult<{ accounts: VenueAccounts; trades: VenueTrades }>> => {
    if (!enabled || !userId) return authoredRefusal('aborted', { key: 'beforeDispatch' });
    const accounts = await tradingAccounts(api, signal);
    if (!accounts.ok) return accounts;
    const venue = venueApi(api);
    const read = await Promise.all(
      accounts.data.owners.map(async (owner) => {
        const [balances, fills] = await Promise.all([venue.balances(owner, signal), venue.fills(owner, EPOCH, signal)]);
        return {
          balances: balances.ok ? { balances: balances.data.value } : null,
          traded: fills.ok ? fills.data.value.length > 0 : null,
        };
      }),
    );
    return {
      ok: true,
      data: {
        accounts: { state: 'read', accounts: [...read.map((account) => account.balances), ...(accounts.data.ownUnread ? [null] : [])] },
        trades: { state: 'read', accounts: [...read.map((account) => account.traded), ...(accounts.data.ownUnread ? [null] : [])] },
      },
    };
  }, `started-venue:${userId}:${enabled}`);
  return useMemo(
    () =>
      resource.status === 'loading'
        ? { accounts: { state: 'loading' }, trades: { state: 'loading' } }
        : resource.status === 'failed'
          ? { accounts: { state: 'unread' }, trades: { state: 'unread' } }
          : resource.data,
    [resource],
  );
}

const EPOCH = new Date(0).toISOString();

const fromProbe = <T>(resource: Resource<T>, read: (data: T) => StepStatus): StepStatus =>
  resource.status === 'loading' ? 'checking' : resource.status === 'failed' ? 'unknown' : read(resource.data);

function ever(resource: Resource<{ found: boolean }>): EverRead {
  if (resource.status === 'loading') return 'loading';
  if (resource.status === 'ready') return resource.data.found ? 'found' : 'none';
  return notVerified(resource.failure) ? 'none' : 'failed';
}

function useGetStarted(enabled: boolean): Step[] {
  const passkeys = useProbe(enabled, 'passkeys', IDENTITY_WEBAUTHN_LIST, { limit: 10 }, startedPasskeysSchema);
  const alerts = useRecordProbe(enabled, 'alerts', NOTIFY_ALERTS, { limit: 100 });
  const venue = useVenueAccounts(enabled);
  const trades = useEver(enabled, 'trade', { kind: ['trade', 'convert'] });

  return useMemo(() => {
    return buildSteps({
      register: 'done',
      secure: fromProbe(passkeys, (data) => securityStatus(data.length)),
      deposit: depositStatus(venue.accounts),
      trade: tradeStatus(ever(trades), venue.trades),
      alert: fromProbe(alerts, (data) => alertStatus(data.items)),
    });
  }, [passkeys, alerts, venue, trades]);
}

export function useStartedTile(
  allowed = true,
): { show: boolean; steps: Step[]; hide: () => void } {
  const { userId } = useSession();
  const [dismissed, setDismissed] = useState(() => readDismissed(userId));
  const [person, setPerson] = useState(userId);
  if (userId !== person) {
    setPerson(userId);
    setDismissed(readDismissed(userId));
  }
  const hide = useCallback(() => {
    writeDismissed(userId);
    setDismissed(true);
  }, [userId]);
  const on = allowed && userId !== null && !dismissed;
  const steps = useGetStarted(on);
  const { complete, settled } = progress(steps);
  const lastOpen = useMemo(() => readLastOpen(userId), [userId]);
  useWhenSet(on && settled ? `${userId}:${complete}` : null, () => writeLastOpen(userId, !complete));
  return { show: on && !complete && (settled || lastOpen), steps, hide };
}
