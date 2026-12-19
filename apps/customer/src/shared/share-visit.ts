import { useEffect, useRef, useState } from 'react';
import type { ApiClient, ApiResult } from './api';
import { IDENTITY_AFFILIATES_SHARE_TAG_HIT } from '@intafaced/contracts/identity-affiliates-procedures';
import { type ProcedureOutput } from '@intafaced/contracts/procedure';

const SHARE_SURFACES = ['promotion', 'card', 'token', 'strategy', 'receipt'] as const;
export type ShareSurface = (typeof SHARE_SURFACES)[number];
export type ShareVisit =
  | { status: 'none' }
  | { status: 'loading' }
  | { status: 'ready'; data: ProcedureOutput<typeof IDENTITY_AFFILIATES_SHARE_TAG_HIT> }
  | { status: 'failed'; failure: Extract<ApiResult<unknown>, { ok: false }> };

const SESSION_STORE = 'intafaced.share-session';

function shareSessionKey(): string {
  try {
    const held = sessionStorage.getItem(SESSION_STORE);
    if (held && /^[A-Za-z0-9_-]{16,64}$/.test(held)) return held;
    const made = crypto.randomUUID().replaceAll('-', '');
    sessionStorage.setItem(SESSION_STORE, made);
    return made;
  } catch {
    return crypto.randomUUID().replaceAll('-', '');
  }
}

const asked = new Map<string, Promise<ShareVisit>>();

export function useShareVisit(api: ApiClient, tag: string | null): ShareVisit {
  const client = useRef(api);
  client.current = api;
  const [visit, setVisit] = useState<{ tag: string; value: ShareVisit } | null>(null);
  useEffect(() => {
    if (!tag) return;
    let live = true;
    const sessionKey = shareSessionKey();
    const key = `${sessionKey}|${tag}`;
    let pending = asked.get(key);
    if (!pending) {
      pending = client.current
        .call(IDENTITY_AFFILIATES_SHARE_TAG_HIT, { tag, sessionKey })
        .then((answer): ShareVisit => (answer.ok ? { status: 'ready', data: answer.data } : { status: 'failed', failure: answer }));
      asked.set(key, pending);
    }
    void pending.then((value) => {
      if (live) setVisit({ tag, value });
    });
    return () => {
      live = false;
    };
  }, [tag]);
  if (!tag) return { status: 'none' };
  return visit?.tag === tag ? visit.value : { status: 'loading' };
}
