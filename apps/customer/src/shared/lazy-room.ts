import { createElement, lazy, useState, type ComponentType } from 'react';
import { loadCopyLanguage } from './i18n';
import { currentPreferences } from './preferences';

const LAZY_RETRY_DELAYS_MS: readonly number[] = [300, 1_200];

export const BUILD_RELOAD_KEY = 'ifc-build-reload';

export type LazyRoomOptions = {
  delays?: readonly number[];
  wait?: (ms: number) => Promise<void>;
  servedEntry?: () => Promise<string | null>;
  reload?: () => void;
};

export const STAY_ON_PAGE: LazyRoomOptions = { servedEntry: async () => null };

type PropsOf<C> = C extends ComponentType<infer P> ? P : never;

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function loadWithRetry<T>(
  load: () => Promise<T>,
  delays: readonly number[] = LAZY_RETRY_DELAYS_MS,
  wait: (ms: number) => Promise<void> = pause,
): Promise<T> {
  for (const delay of delays) {
    try {
      return await load();
    } catch {
      await wait(delay);
    }
  }
  return load();
}

const moduleEntries = (root: ParentNode) =>
  [...root.querySelectorAll('script[type="module"][src]')].map((script) => script.getAttribute('src')).join(' ');

const runningEntry = () => moduleEntries(document);

async function readServedEntry(): Promise<string | null> {
  const reply = await fetch(import.meta.env.BASE_URL, { cache: 'no-store', credentials: 'same-origin' });
  if (!reply.ok) return null;
  return moduleEntries(new DOMParser().parseFromString(await reply.text(), 'text/html'));
}

function readMark(): string | null {
  try {
    return sessionStorage.getItem(BUILD_RELOAD_KEY);
  } catch {
    return null;
  }
}

function writeMark(entry: string): boolean {
  try {
    sessionStorage.setItem(BUILD_RELOAD_KEY, entry);
    return true;
  } catch {
    return false;
  }
}

export async function reloadIntoNewBuild(
  servedEntry: () => Promise<string | null> = readServedEntry,
  reload: () => void = () => location.reload(),
  running: () => string = runningEntry,
): Promise<boolean> {
  let served: string | null;
  try {
    served = await servedEntry();
  } catch {
    return false;
  }
  if (!served || served === running() || readMark() === served || !writeMark(served)) return false;
  reload();
  return true;
}

/**
 * External: Safari never asks again for a file a room imports once that file failed, whatever address it is asked for under: only a new page does.
 */
async function reloadReachableApp(
  servedEntry: () => Promise<string | null> = readServedEntry,
  reload: () => void = () => location.reload(),
): Promise<boolean> {
  const served = await servedEntry().catch(() => null);
  if (!served) return false;
  reload();
  return true;
}

const failedRooms = new Set<() => void>();

export function retryFailedRooms(): void {
  const renewals = [...failedRooms];
  failedRooms.clear();
  for (const renew of renewals) renew();
}

export function lazyRoom<M extends { default: unknown }>(
  load: () => Promise<M>,
  options: LazyRoomOptions = {},
): ComponentType<PropsOf<M['default']>> & { preload: () => Promise<void> } {
  return lazyPart(load, options);
}

export function lazyPart<M extends { default: unknown }>(
  load: () => Promise<M>,
  options: LazyRoomOptions = {},
): ComponentType<PropsOf<M['default']>> & { preload: () => Promise<void> } {
  let loaded: ComponentType<object> | null = null;
  let preloading: Promise<void> | null = null;
  const resolveRoom = async (): Promise<ComponentType<object>> => {
    if (loaded !== null) return loaded;
    const { default: room } = await loadWithRetry(load, options.delays, options.wait);
    await loadCopyLanguage(currentPreferences().language);
    loaded = room as ComponentType<object>;
    return loaded;
  };
  const make = (triedAgain: boolean) =>
    lazy(async () => {
      try {
        return { default: await resolveRoom() };
      } catch (error) {
        const reloading = triedAgain
          ? await reloadReachableApp(options.servedEntry, options.reload)
          : await reloadIntoNewBuild(options.servedEntry, options.reload);
        if (reloading) return new Promise<never>(() => undefined);
        failedRooms.add(() => {
          current = make(true);
        });
        throw error;
      }
    });
  let current = make(false);
  const preload = () => {
    if (loaded !== null) return Promise.resolve();
    preloading ??= resolveRoom()
      .then(() => undefined)
      .catch((error: unknown) => {
        preloading = null;
        throw error;
      });
    return preloading;
  };
  function LazyRoom(props: PropsOf<M['default']>) {
    const [type] = useState(() => loaded ?? current);
    return createElement(type, props as object);
  }
  return Object.assign(LazyRoom, { preload });
}
