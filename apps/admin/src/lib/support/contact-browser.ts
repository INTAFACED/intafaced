/** Browser hop for the support contact settings. Same-origin BFF only; no credential is held here. */
import { founderMutationHeaders } from '@/lib/founder-browser';
import type { RefusalView } from '@/lib/refusal-copy';
import { readContactChannels, type ContactChannels, type ContactSetRequest } from './contact';
import type { SupportContactView } from './contact-server';
import { isRecord } from '@intafaced/contracts/guards';

export type ContactDeskView = SupportContactView;

export async function fetchContact(signal?: AbortSignal): Promise<ContactDeskView | null> {
  try {
    const res = await fetch('/api/support/contact', { cache: 'no-store', credentials: 'same-origin', ...(signal ? { signal } : {}) });
    if (!res.ok) return null;
    const body: unknown = await res.json();
    return isRecord(body) && typeof body.asOf === 'string' && isRecord(body.contact) ? (body as unknown as ContactDeskView) : null;
  } catch {
    return null;
  }
}

export type ContactReply = { readonly ok: true; readonly contact: ContactChannels } | { readonly ok: false; readonly refusal: RefusalView };

const UNKNOWN: Extract<ContactReply, { ok: false }> = {
  ok: false,
  refusal: {
    title: 'The outcome is not known',
    body: 'The console could not tell whether that went through.',
    next: 'Reload the details to see what is stored before changing them again.',
    code: null,
    changed: 'unknown',
  },
};

export function readContactReply(raw: unknown): ContactReply {
  if (!isRecord(raw)) return UNKNOWN;
  if (raw.ok === true) {
    const contact = readContactChannels(raw.contact);
    return contact ? { ok: true, contact } : UNKNOWN;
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

export type ContactApprovalReply =
  | { readonly ok: true; readonly approval: { readonly approvalId: string; readonly operationId?: string; readonly status: string } }
  | { readonly ok: false; readonly refusal: RefusalView };

async function postContactAction(body: Record<string, unknown>): Promise<ContactApprovalReply> {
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
    const res = await fetch('/api/support/contact', {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      cache: 'no-store',
      credentials: 'same-origin',
    });
    const raw: unknown = await res.json().catch(() => null);
    if (
      isRecord(raw) &&
      raw.ok === true &&
      isRecord(raw.approval) &&
      typeof raw.approval.approvalId === 'string' &&
      typeof raw.approval.status === 'string'
    ) {
      return {
        ok: true,
        approval: {
          approvalId: raw.approval.approvalId,
          ...(typeof raw.approval.operationId === 'string' ? { operationId: raw.approval.operationId } : {}),
          status: raw.approval.status,
        },
      };
    }
    const parsed = readContactReply(raw);
    return parsed.ok ? UNKNOWN : parsed;
  } catch {
    return UNKNOWN;
  }
}

export const proposeContactApproval = (request: ContactSetRequest): Promise<ContactApprovalReply> =>
  postContactAction({ action: 'propose', ...request });

export const approveContactApproval = (request: ContactSetRequest, approvalId: string): Promise<ContactApprovalReply> =>
  postContactAction({ action: 'approve', ...request, approvalId });

export async function postContact(request: ContactSetRequest): Promise<ContactReply> {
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
    const res = await fetch('/api/support/contact', {
      method: 'POST',
      headers,
      body: JSON.stringify(request),
      cache: 'no-store',
      credentials: 'same-origin',
    });
    return readContactReply(await res.json().catch(() => null));
  } catch {
    return UNKNOWN;
  }
}
