import { useCallback, useRef, useState } from 'react';
import { z } from 'zod';
import {
  HOME_TILES_NAMESPACE,
  homeTilesPreferenceSchema,
  homeTilesRequestId,
  homeTilesValueSchema,
  type HomeTilesValue,
} from '@intafaced/contracts/home-tiles-preferences';
import { useSession } from '../../session';
import type { ApiResult } from '../../../shared/api';
import { callAs } from '../../../shared/api';
import { useWhenSet } from '../../../shared/outside';
import { held, useResource } from '../../../shared/resource';
import { IDENTITY_PREFERENCES_GET, IDENTITY_PREFERENCES_SET } from '@intafaced/contracts/identity-preferences-procedures';

const storedSchema = homeTilesPreferenceSchema.extend({ outcome: z.literal('stored') });

const deviceKey = (userId: string) => `intafaced.customer.home.tiles.v1:${userId}`;
function readDevice(userId: string | null): HomeTilesValue | null {
  if (!userId) return null;
  try {
    const parsed = homeTilesValueSchema.safeParse(JSON.parse(localStorage.getItem(deviceKey(userId)) ?? 'null'));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
function writeDevice(userId: string, value: HomeTilesValue | null): void {
  try {
    if (value) localStorage.setItem(deviceKey(userId), JSON.stringify(value));
    else localStorage.removeItem(deviceKey(userId));
  } catch {
  }
}

type Failure = Extract<ApiResult<unknown>, { ok: false }>;
const isConflict = (result: Failure) =>
  result.status === 409 || result.code === 'CONFLICT' || result.message.includes('preferences.version_conflict');
const isRefused = (result: Failure) =>
  result.message.includes('preferences_value_invalid') || result.message.includes('preferences_idempotency_conflict');

export type SaveOutcome = 'saved' | 'conflict' | 'refused' | 'not-saved';
export interface HomeLayout {
  layout: HomeTilesValue | null;
  loading: boolean;
  save: (next: HomeTilesValue | null) => Promise<SaveOutcome>;
}

export function useHomeLayout(): HomeLayout {
  const { api, userId } = useSession();
  const [layout, setLayout] = useState<HomeTilesValue | null>(() => readDevice(userId));
  const [read, setRead] = useState(false);
  const readRef = useRef(false);
  const savingRef = useRef(false);
  const version = useRef(0);
  const shown = useRef(layout);
  shown.current = layout;

  const adopt = useCallback(
    (nextVersion: number, value: HomeTilesValue | null) => {
      version.current = nextVersion;
      readRef.current = true;
      setLayout(value);
      setRead(true);
      if (userId) writeDevice(userId, value);
    },
    [userId],
  );

  const reread = useCallback(
    async (signal?: AbortSignal): Promise<boolean> => {
      if (!userId) return false;
      const result = await callAs(api, IDENTITY_PREFERENCES_GET, { namespace: HOME_TILES_NAMESPACE }, homeTilesPreferenceSchema, {
        signal,
      });
      if (!result.ok) return false;
      adopt(result.data.version, result.data.value);
      return true;
    },
    [api, userId, adopt],
  );

  const [person, setPerson] = useState(userId);
  if (userId !== person) {
    setPerson(userId);
    setLayout(readDevice(userId));
    setRead(false);
    readRef.current = false;
    version.current = 0;
  }
  const account = useResource(
    (signal) =>
      userId
        ? callAs(api, IDENTITY_PREFERENCES_GET, { namespace: HOME_TILES_NAMESPACE }, homeTilesPreferenceSchema, { signal })
        : held<never>(),
    `home-tiles:${userId}`,
  );
  useWhenSet(account.resource.status === 'ready' ? account.resource.data : null, (data) => {
    if (!readRef.current && !savingRef.current) adopt(data.version, data.value);
  });

  const loading = Boolean(userId) && !read && account.resource.status !== 'failed';

  const save = useCallback(
    async (next: HomeTilesValue | null): Promise<SaveOutcome> => {
      if (!userId) return 'not-saved';
      const before = shown.current;
      setLayout(next);
      savingRef.current = true;
      try {
        if (!readRef.current) {
          const current = await callAs(api, IDENTITY_PREFERENCES_GET, { namespace: HOME_TILES_NAMESPACE }, homeTilesPreferenceSchema);
          if (!current.ok) {
            setLayout(before);
            return 'not-saved';
          }
          version.current = current.data.version;
          readRef.current = true;
          setRead(true);
        }
        const ifVersion = version.current;
        const value = next ?? { order: [], hidden: [] };
        const result = await callAs(
          api,
          IDENTITY_PREFERENCES_SET,
          { namespace: HOME_TILES_NAMESPACE, value, ifVersion, clientRequestId: homeTilesRequestId(userId, ifVersion, value) },
          storedSchema,
        );
        if (result.ok) {
          adopt(result.data.version, result.data.value);
          return 'saved';
        }
        if (isConflict(result)) {
          if (await reread()) return 'conflict';
          setLayout(before);
          return 'not-saved';
        }
        setLayout(before);
        return isRefused(result) ? 'refused' : 'not-saved';
      } finally {
        savingRef.current = false;
      }
    },
    [api, userId, reread, adopt],
  );

  return { layout, loading, save };
}
