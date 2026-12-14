import { useCallback, useMemo, useRef, useState } from 'react';
import { z } from 'zod';
import { useSession } from '../../session';
import type { ApiResult } from '../../../shared/api';
import { useEventListener, useMounted } from '../../../shared/outside';
import { held, useResource } from '../../../shared/resource';
import { keyOf } from '../../../shared/resource-key';
import type { Loadable } from './data';
import { useDataEnv, useSource } from './data';
import {
  announceChange,
  inboxPolicy,
  listNotifications,
  markAllRead,
  markRead,
  NOTIFICATIONS_CHANGED,
  unreadCount,
  type InboxPolicy,
  type Notification,
} from './notify-api';
import type { NotifyMarket } from './notify-view';
import { marketRow } from '@intafaced/contracts/customer-screens-notifications-use-notifications';

const UNREAD_INTERVAL_MS = 50_000;
const MARKETS_INTERVAL_MS = 300_000;
const POLICY_INTERVAL_MS = 300_000;

export function useUnreadCount(): number | null {
  const env = useDataEnv();
  const key = `notify-unread:${env.userId ?? 'none'}`;
  const source = useMemo(
    () =>
      env.poller.source<number>(
        key,
        async (signal) => {
          const result = await unreadCount(env.api, signal);
          return result.ok
            ? { ok: true, data: result.data }
            : { ok: false, reason: result.reason, code: result.code, status: result.status };
        },
        { intervalMs: UNREAD_INTERVAL_MS },
      ),
    [env, key],
  );
  const load: Loadable<number> = useSource(source);
  useEventListener(window, NOTIFICATIONS_CHANGED, () => env.poller.refresh(key));
  return load.status === 'ready' ? load.data : null;
}

export function useInboxPolicy(): Loadable<InboxPolicy> {
  const env = useDataEnv();
  const source = useMemo(
    () =>
      env.poller.source<InboxPolicy>(
        'notify-inbox-policy',
        async (signal) => {
          const result = await inboxPolicy(env.api, signal);
          return result.ok
            ? { ok: true, data: result.data }
            : { ok: false, reason: result.reason, code: result.code, status: result.status };
        },
        { intervalMs: POLICY_INTERVAL_MS },
      ),
    [env],
  );
  return useSource(source);
}

export function badgeText(unread: number, cap: number | null): string {
  return cap !== null && unread > cap ? `${cap}+` : String(unread);
}

function useMarketNames(): { settled: boolean; markets: ReadonlyMap<string, NotifyMarket> } {
  const env = useDataEnv();
  const source = useMemo(
    () =>
      env.poller.source<NotifyMarket[]>(
        'notify-markets',
        async (signal) => {
          const result = await env.api.rest('/markets', z.array(marketRow), { query: { limit: 500 }, signal });
          return result.ok
            ? { ok: true, data: result.data.filter((row) => row.spot !== false).map(({ id, base, quote }) => ({ id, base, quote })) }
            : { ok: false, reason: result.reason, code: result.code, status: result.status };
        },
        { intervalMs: MARKETS_INTERVAL_MS },
      ),
    [env],
  );
  const load = useSource(source);
  const settled = useRef(false);
  if (load.status !== 'loading') settled.current = true;
  const markets = useMemo(() => new Map(load.status === 'ready' ? load.data.map((market) => [market.id, market]) : []), [load]);
  return { settled: settled.current, markets };
}

type Failure = Extract<ApiResult<unknown>, { ok: false }>;
export type InboxState =
  { status: 'loading' } | { status: 'ready'; items: Notification[]; nextCursor: string | null } | { status: 'failed'; failure: Failure };

export interface Inbox {
  state: InboxState;
  actionFailed: boolean;
  loadingMore: boolean;
  reload: () => void;
  loadMore: () => void;
  read: (id: string) => void;
  readAll: () => Promise<void>;
}

export const inboxKey = (read: { userId: string | null; limit: number; unreadOnly: boolean; enabled: boolean; cycle: number }) =>
  `notify-inbox:${keyOf(read.userId, read.limit, read.unreadOnly, read.enabled, read.cycle)}`;

export function useInbox({ limit, unreadOnly, enabled = true }: { limit: number; unreadOnly: boolean; enabled?: boolean }): Inbox {
  const { api, userId } = useSession();
  const [state, setState] = useState<InboxState>({ status: 'loading' });
  const [cycle, setCycle] = useState(0);
  const [actionFailed, setActionFailed] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const alive = useMounted(true);

  const live = enabled && Boolean(userId);
  const key = inboxKey({ userId, limit, unreadOnly, enabled, cycle });
  const { resource } = useResource<{ items: Notification[]; nextCursor: string | null }>(
    live
      ? async (signal) => {
          const result = await listNotifications(api, { limit, unreadOnly }, signal);
          if (!result.ok) return result;
          const mine = result.data.items.filter(
            (item, index, all) => item.userId === userId && all.findIndex((other) => other.id === item.id) === index,
          );
          return { ok: true, data: { items: mine, nextCursor: result.data.nextCursor } };
        }
      : held,
    key,
  );
  const answer = resource.status === 'loading' ? null : resource;
  const [adopted, setAdopted] = useState({ key, answer });
  if (adopted.key !== key || adopted.answer !== answer) {
    setAdopted({ key, answer });
    if (answer && answer !== adopted.answer)
      setState(answer.status === 'ready' ? { status: 'ready', ...answer.data } : { status: 'failed', failure: answer.failure });
    else if (adopted.key !== key && live) {
      setState({ status: 'loading' });
      setActionFailed(false);
    }
  }

  const reload = useCallback(() => setCycle((value) => value + 1), []);

  const loadMore = useCallback(() => {
    if (state.status !== 'ready' || !state.nextCursor || loadingMore) return;
    setLoadingMore(true);
    setActionFailed(false);
    void listNotifications(api, { limit, unreadOnly, cursor: state.nextCursor }).then((result) => {
      if (!alive.current) return;
      setLoadingMore(false);
      if (!result.ok) return setActionFailed(true);
      setState((current) => {
        if (current.status !== 'ready') return current;
        const seen = new Set(current.items.map((item) => item.id));
        const fresh = result.data.items.filter((item) => item.userId === userId && !seen.has(item.id));
        return { status: 'ready', items: [...current.items, ...fresh], nextCursor: result.data.nextCursor };
      });
    });
  }, [alive, api, limit, unreadOnly, loadingMore, state, userId]);

  const read = useCallback(
    (id: string) => {
      const stamped = new Date().toISOString();
      setState((current) =>
        current.status === 'ready'
          ? { ...current, items: current.items.map((item) => (item.id === id && !item.readAt ? { ...item, readAt: stamped } : item)) }
          : current,
      );
      void markRead(api, [id]).then((result) => {
        announceChange();
        if (!result.ok && alive.current) {
          setActionFailed(true);
          reload();
        }
      });
    },
    [alive, api, reload],
  );

  const readAll = useCallback(async () => {
    setActionFailed(false);
    const result = await markAllRead(api);
    announceChange();
    if (!alive.current) return;
    if (!result.ok) {
      setActionFailed(true);
      return;
    }
    const stamped = new Date().toISOString();
    setState((current) =>
      current.status === 'ready'
        ? unreadOnly
          ? { status: 'ready', items: [], nextCursor: null }
          : { ...current, items: current.items.map((item) => (item.readAt ? item : { ...item, readAt: stamped })) }
        : current,
    );
  }, [alive, api, unreadOnly]);

  return { state, actionFailed, loadingMore, reload, loadMore, read, readAll };
}

const LOADING: InboxState = { status: 'loading' };

export function useInboxView(options: Parameters<typeof useInbox>[0]): {
  inbox: Inbox;
  state: InboxState;
  markets: ReadonlyMap<string, NotifyMarket>;
} {
  const inbox = useInbox(options);
  const { settled, markets } = useMarketNames();
  const { state } = inbox;
  const waiting = !settled && state.status === 'ready' && state.items.some((item) => typeof item.params.marketId === 'string');
  return { inbox, state: waiting ? LOADING : state, markets };
}
