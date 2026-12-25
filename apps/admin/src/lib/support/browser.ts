import { isRecord } from '@intafaced/contracts/guards';
import { founderMutationHeaders } from '@/lib/founder-browser';
import type { RefusalView } from '@/lib/refusal-copy';
import type { SupportActionRequest } from './model';
import type { SupportQueueView, SupportTicketView } from './types';

function isView<T>(body: unknown, parts: readonly string[]): body is T {
  return isRecord(body) && typeof body.asOf === 'string' && parts.every((k) => isRecord(body[k]));
}

export async function fetchQueue(signal?: AbortSignal): Promise<SupportQueueView | null> {
  try {
    const res = await fetch('/api/support', { cache: 'no-store', credentials: 'same-origin', ...(signal ? { signal } : {}) });
    if (!res.ok) return null;
    const body: unknown = await res.json();
    return isView<SupportQueueView>(body, ['queue']) ? body : null;
  } catch {
    return null;
  }
}

export async function fetchTicket(id: string, signal?: AbortSignal): Promise<SupportTicketView | null> {
  try {
    const res = await fetch(`/api/support?view=ticket&id=${encodeURIComponent(id)}`, {
      cache: 'no-store',
      credentials: 'same-origin',
      ...(signal ? { signal } : {}),
    });
    if (!res.ok) return null;
    const body: unknown = await res.json();
    return isView<SupportTicketView>(body, ['detail']) ? body : null;
  } catch {
    return null;
  }
}

export type ActionReply =
  | { readonly ok: true; readonly action: SupportActionRequest['action']; readonly summary: string }
  | { readonly ok: false; readonly refusal: RefusalView };

const UNKNOWN: Extract<ActionReply, { ok: false }> = {
  ok: false,
  refusal: {
    title: 'The outcome is not known',
    body: 'The console could not tell whether that went through.',
    next: 'Read the ticket again to see where it stands before doing anything twice.',
    code: null,
    changed: 'unknown',
  },
};

function readActionReply(raw: unknown): ActionReply {
  if (!isRecord(raw)) return UNKNOWN;
  if (raw.ok === true && (raw.action === 'reply' || raw.action === 'status') && typeof raw.summary === 'string') {
    return { ok: true, action: raw.action, summary: raw.summary };
  }
  const r = raw.refusal;
  if (
    raw.ok === false &&
    isRecord(r) &&
    typeof r.title === 'string' &&
    typeof r.body === 'string' &&
    typeof r.next === 'string' &&
    (r.changed === 'no' || r.changed === 'unknown')
  ) {
    return {
      ok: false,
      refusal: { title: r.title, body: r.body, next: r.next, code: typeof r.code === 'string' ? r.code : null, changed: r.changed },
    };
  }
  return UNKNOWN;
}

export async function postSupportAction(request: SupportActionRequest): Promise<ActionReply> {
  let headers: Record<string, string>;
  try {
    headers = await founderMutationHeaders();
  } catch (error) {
    return {
      ok: false,
      refusal: {
        title: 'Nothing was sent',
        body: error instanceof Error ? error.message : 'Your founder session could not be confirmed.',
        next: 'Sign in again, then repeat the step.',
        code: null,
        changed: 'no',
      },
    };
  }
  try {
    const res = await fetch('/api/support', {
      method: 'POST',
      headers,
      body: JSON.stringify(request),
      cache: 'no-store',
      credentials: 'same-origin',
    });
    return readActionReply(await res.json().catch(() => null));
  } catch {
    return UNKNOWN;
  }
}
