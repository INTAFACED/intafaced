import { useMemo } from 'react';
import { useKept } from '../../shared/kept';
import { useResource } from '../../shared/resource';
import { keyOf } from '../../shared/resource-key';
import { outreachPublicProblem } from '@intafaced/contracts/outreach-public';
import { OPS_OUTREACH_PUBLIC_SETTINGS } from '@intafaced/contracts/ops-public-procedures';
import { useApi } from '../session';

/**
 * The store link /app shows (SP-pages-03): the founders' https store address from the outreach desk, or `null` when none is
 * set, the desk has not answered yet, or it could not be read. Nothing is built in, so `null` means the page says there is
 * no store app. A value the contract would refuse is never linked.
 */
export function appStoreHref(read: { ok: true; appStoreUrl: string | null } | { ok: false }): string | null {
  if (!read.ok || read.appStoreUrl === null) return null;
  return outreachPublicProblem('appStoreUrl', read.appStoreUrl) === null ? read.appStoreUrl.trim() : null;
}

/** Reads `outreach.publicSettings` (public: a signed-out visitor reads it too) for the store link. */
export function useAppStoreLink(): string | null {
  const api = useApi();
  const { resource } = useResource(
    (signal) => api.call(OPS_OUTREACH_PUBLIC_SETTINGS, undefined, { signal }),
    `app-store-link:${keyOf(api)}`,
  );
  const answered = useMemo(
    () =>
      resource.status === 'loading'
        ? null
        : { href: appStoreHref(resource.status === 'ready' ? { ok: true, appStoreUrl: resource.data.appStoreUrl } : { ok: false }) },
    [resource],
  );
  return useKept(answered)?.href ?? null;
}
