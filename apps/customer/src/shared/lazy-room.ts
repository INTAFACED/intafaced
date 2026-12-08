import { createElement, lazy, useState, type ComponentType } from 'react';
import { loadCopyLanguage } from './i18n';
import { currentPreferences } from './preferences';

/** Pauses before each new request for a lazy file that failed: one dropped request is not a broken page. */
const LAZY_RETRY_DELAYS_MS: readonly number[] = [300, 1_200];

/** The key under which a tab remembers the build it reloaded into, so a missing file reloads it at most once per build. */
export const BUILD_RELOAD_KEY = 'ifc-build-reload';

export type LazyRoomOptions = {
  delays?: readonly number[];
  wait?: (ms: number) => Promise<void>;
  /** The module scripts index.html names now; null when it cannot be read. */
  servedEntry?: () => Promise<string | null>;
  reload?: () => void;
};

type PropsOf<C> = C extends ComponentType<infer P> ? P : never;

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Asks for a lazy file again after each failure. The bundler's preload puts a fresh link in for a stylesheet that failed. */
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

/** The module scripts this tab is running. */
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

/**
 * True when a newer build is out and this tab is reloading into it. A tab reloads into one build once: when the same
 * build is out again after that reload, the failure is shown instead, so a broken deploy never loops.
 */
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
 * Loads the page again when the app can be reached. Safari never asks again for a file a room imports once that file
 * failed, whatever address the room is asked for under: only a new page does.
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

/** Lets every room whose file failed ask for it afresh on its next render: a room boundary's "Try again". */
export function retryFailedRooms(): void {
  const renewals = [...failedRooms];
  failedRooms.clear();
  for (const renew of renewals) renew();
}

/**
 * A page loaded on demand that survives a failed request. Each file is asked for again before the page fails; when it
 * still fails and a newer build is out, the tab loads that build once. Otherwise the error reaches the nearest room
 * boundary and stays there until `retryFailedRooms` asks for the file afresh. A file that fails again after that loads
 * the page again: each such reload takes a press of "Try again", so it never loops.
 *
 * Once its file has loaded (or `preload` loaded it), a page drawn afresh is drawn at once, with no wait behind Suspense;
 * one already drawn keeps the way it was first drawn, so nothing in it starts over.
 */
export function lazyRoom<M extends { default: unknown }>(
  load: () => Promise<M>,
  options: LazyRoomOptions = {},
): ComponentType<PropsOf<M['default']>> {
  return lazyPart(load, options);
}

/** `lazyRoom` with `preload`: loads its file ahead of a draw (a test that draws the page as a browser does once it arrived). */
export function lazyPart<M extends { default: unknown }>(
  load: () => Promise<M>,
  options: LazyRoomOptions = {},
): ComponentType<PropsOf<M['default']>> & { preload: () => Promise<void> } {
  let loaded: ComponentType<object> | null = null;
  const make = (triedAgain: boolean) =>
    lazy(async () => {
      try {
        const { default: room } = await loadWithRetry(load, options.delays, options.wait);
        // A person who reads another language never sees the part in English first: its text comes beside its file.
        await loadCopyLanguage(currentPreferences().language);
        loaded = room as ComponentType<object>;
        return { default: loaded };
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
  const preload = async () => {
    const { default: room } = await loadWithRetry(load, options.delays, options.wait);
    await loadCopyLanguage(currentPreferences().language);
    loaded = room as ComponentType<object>;
  };
  function LazyRoom(props: PropsOf<M['default']>) {
    const [type] = useState(() => loaded ?? current);
    return createElement(type, props as object);
  }
  return Object.assign(LazyRoom, { preload });
}
