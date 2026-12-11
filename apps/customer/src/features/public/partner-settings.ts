import { useMemo } from 'react';
import { useKept } from '../../shared/kept';
import { useResource } from '../../shared/resource';
import { keyOf } from '../../shared/resource-key';
import { OPS_OUTREACH_PUBLIC_SETTINGS } from '@intafaced/contracts/ops-public-procedures';
import { useApi } from '../session';
import { partnerEnquiryHref } from './public-pages';

export type PartnerSettings = {
  readonly status: 'loading' | 'ready' | 'unread';
  readonly formHref: string | null;
  readonly terms: string | null;
};

export function mergePartnerSettings(
  read: { ok: true; joinUrl: string | null; partnerTerms: string | null; revision: number } | { ok: false },
  build: string | undefined,
): PartnerSettings {
  const fallback = partnerEnquiryHref(build);
  if (!read.ok) return { status: 'unread', formHref: fallback, terms: null };
  const formHref = read.revision > 0 ? partnerEnquiryHref(read.joinUrl ?? undefined) : fallback;
  return { status: 'ready', formHref, terms: read.partnerTerms };
}

const LOADING: PartnerSettings = { status: 'loading', formHref: null, terms: null };

export function usePartnerSettings(): PartnerSettings {
  const api = useApi();
  const build = import.meta.env.VITE_JOIN_URL as string | undefined;
  const { resource } = useResource(
    (signal) => api.call(OPS_OUTREACH_PUBLIC_SETTINGS, undefined, { signal }),
    `partner-settings:${keyOf(api, build)}`,
  );
  const answered = useMemo(
    () =>
      resource.status === 'loading'
        ? null
        : mergePartnerSettings(resource.status === 'ready' ? { ok: true, ...resource.data } : { ok: false }, build),
    [resource, build],
  );
  return useKept(answered) ?? LOADING;
}
