import { readAdminJson } from '@/lib/admin-json';
import { adminBffSession } from '@/lib/admin-bff-gate';
import { adminSessionErrorResponse } from '@/lib/founder-session';
import { moduleDisabledResponse } from '@/lib/modules';
import { approvePublish, publishIncident, requestPublish } from '@/lib/notify/incidents-server';
import { checkChangelogDraft } from '@/lib/notify/changelog-model';
import { draftChangelogEntry, loadChangelogDesk } from '@/lib/notify/changelog-server';

/**
 * The developer changelog desk (DV-versioning-02, J-developer-18 #4).
 *
 *   GET                                                                       changelog entries (drafts too); approvals
 *   POST { op: 'draft', basis, title, body, area, breaking, releaseOn, migrationNote }   a draft entry
 *   POST { op: 'request' | 'approve' | 'publish', noticeId, ... }             the four-eyes publish, as on the incident desk
 *
 * Founder-only: the console admits a founder session alone, and svc-notify takes a publish only with `admin:write` and an
 * approval a second founder gave. svc-notify records the founder from their own token. No money moves.
 */

export const dynamic = 'force-dynamic';

const NO_STORE = { 'cache-control': 'no-store' } as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID = /^[A-Za-z0-9_.:-]{1,128}$/;

const incomplete = (body: string) =>
  Response.json(
    {
      ok: false,
      title: 'That request is not complete',
      body,
      next: 'Nothing was changed. Correct it and try again.',
      code: null,
      changed: 'no',
    },
    { status: 400, headers: NO_STORE },
  );

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const blankToNull = (v: unknown) => (v === null || v === undefined || v === '' ? null : str(v));

export async function GET(request: Request) {
  const disabled = moduleDisabledResponse('notify');
  if (disabled) return disabled;
  const session = await adminBffSession(request);
  if (session instanceof Response) return session;
  return Response.json(await loadChangelogDesk(session), { headers: NO_STORE });
}

export async function POST(request: Request) {
  const disabled = moduleDisabledResponse('notify');
  if (disabled) return disabled;
  const session = await adminBffSession(request);
  if (session instanceof Response) return session;
  try {
    const body = await readAdminJson(request);
    const send = ({ status, reply }: { status: number; reply: unknown }) => Response.json(reply, { status, headers: NO_STORE });
    switch (body.op) {
      case 'draft': {
        const basis = blankToNull(body.basis);
        if (basis !== null && !UUID.test(basis)) return incomplete('The basis is not a notice id.');
        if (typeof body.breaking !== 'boolean') return incomplete('Say whether the entry is breaking.');
        const input = {
          title: str(body.title),
          body: str(body.body),
          area: str(body.area),
          breaking: body.breaking,
          releaseOn: blankToNull(body.releaseOn),
          migrationNote: blankToNull(body.migrationNote),
        };
        const check = checkChangelogDraft(input);
        if (!check.ok) return incomplete(check.why);
        return send(await draftChangelogEntry(session, { ...input, basis }));
      }
      case 'request':
        if (!UUID.test(str(body.noticeId))) return incomplete('Which draft?');
        return send(await requestPublish(session, { kind: 'notice', id: str(body.noticeId) }));
      case 'approve':
        if (!UUID.test(str(body.noticeId)) || !ID.test(str(body.approvalId))) return incomplete('Which draft and which approval?');
        return send(await approvePublish(session, { kind: 'notice', id: str(body.noticeId) }, str(body.approvalId)));
      case 'publish':
        if (!UUID.test(str(body.noticeId)) || !ID.test(str(body.approvalId)) || !ID.test(str(body.operationId)))
          return incomplete('Which draft and which approval?');
        return send(await publishIncident(session, str(body.noticeId), str(body.approvalId), str(body.operationId)));
      default:
        return incomplete('Unknown action.');
    }
  } catch (error) {
    return adminSessionErrorResponse(error);
  }
}
