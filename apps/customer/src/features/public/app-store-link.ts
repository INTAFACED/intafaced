import { useMemo } from 'react';
import { useKept } from '../../shared/kept';
import { useResource } from '../../shared/resource';
import { keyOf } from '../../shared/resource-key';
import { outreachPublicProblem } from '@intafaced/contracts/outreach-public';
import { OPS_OUTREACH_PUBLIC_SETTINGS } from '@intafaced/contracts/ops-public-procedures';
import { useApi } from '../session';

function appStoreHref(read: { ok: true; appStoreUrl: string | null } | { ok: false }): string | null {
  if (!read.ok || read.appStoreUrl === null) return null;
  return outreachPublicProblem('appStoreUrl', read.appStoreUrl) === null ? read.appStoreUrl.trim() : null;
}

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
