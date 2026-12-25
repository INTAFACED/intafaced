import { founderMutationHeaders } from '@/lib/founder-browser';
import { publishApprovalOf, type IncidentDeskReply, type IncidentDeskView } from './incidents-model';
import { isRecord } from '@intafaced/contracts/guards';

function isPart(raw: unknown): boolean {
  if (!isRecord(raw)) return false;
  if (raw.kind === 'failed') {
    return (
      typeof raw.message === 'string' &&
      (raw.code === null || typeof raw.code === 'string') &&
      typeof raw.notBuilt === 'boolean' &&
      typeof raw.forbidden === 'boolean'
    );
  }
  return raw.kind === 'ok' && 'data' in raw;
}

function isIncidentDeskView(raw: unknown): raw is IncidentDeskView {
  return (
    isRecord(raw) &&
    typeof raw.asOf === 'string' &&
    typeof raw.me === 'string' &&
    isPart(raw.notices) &&
    isPart(raw.postmortems) &&
    isPart(raw.templates) &&
    isPart(raw.components) &&
    isPart(raw.approvals)
  );
}

export async function fetchIncidentDesk(): Promise<IncidentDeskView | null> {
  try {
    const res = await fetch('/api/notify-incidents', { cache: 'no-store', credentials: 'same-origin' });
    if (!res.ok) return null;
    const body: unknown = await res.json();
    return isIncidentDeskView(body) ? body : null;
  } catch {
    return null;
  }
}

const unknown = (body: string): IncidentDeskReply => ({
  ok: false,
  title: 'The outcome is not known',
  body,
  next: 'Read the desk again before trying again.',
  code: null,
  changed: 'unknown',
});

export const postIncidentChange = (body: Record<string, unknown>) => postNotifyChange('/api/notify-incidents', body);

export async function postNotifyChange(
  path: '/api/notify-incidents' | '/api/notify-maintenance' | '/api/notify-notices',
  body: Record<string, unknown>,
): Promise<IncidentDeskReply> {
  let headers: Record<string, string>;
  try {
    headers = await founderMutationHeaders();
  } catch (error) {
    return {
      ok: false,
      title: 'You are signed out',
      body: error instanceof Error ? error.message : 'Your founder session is unavailable.',
      next: 'Sign in again. Nothing was changed.',
      code: null,
      changed: 'no',
    };
  }
  try {
    const res = await fetch(path, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      cache: 'no-store',
      credentials: 'same-origin',
    });
    const answer: unknown = await res.json().catch(() => null);
    if (isRecord(answer) && answer.ok === true && typeof answer.what === 'string') {
      const approval = publishApprovalOf(answer.approval);
      return approval ? { ok: true, what: answer.what, approval } : { ok: true, what: answer.what };
    }
    if (isRecord(answer) && typeof answer.title === 'string' && typeof answer.body === 'string' && typeof answer.next === 'string')
      return {
        ok: false,
        title: answer.title,
        body: answer.body,
        next: answer.next,
        code: typeof answer.code === 'string' ? answer.code : null,
        changed: answer.changed === 'unknown' ? 'unknown' : 'no',
      };
    return unknown('The console answered in a shape it does not understand.');
  } catch {
    return unknown('The connection ended before the console answered, so it is not known whether the change was made.');
  }
}
