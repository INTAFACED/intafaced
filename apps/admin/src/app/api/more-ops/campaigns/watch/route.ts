import { readAdminJson } from '@/lib/admin-json';
import { adminBffSession } from '@/lib/admin-bff-gate';
import { adminSessionErrorResponse } from '@/lib/founder-session';
import { moduleDisabledResponse } from '@/lib/modules';
import {
  checkAlert,
  checkDeactivate,
  checkDownload,
  checkExport,
  checkGenerate,
  checkImport,
  checkPublish,
  checkWatchCampaign,
  deactivateVoucher,
  downloadExport,
  generateCodes,
  importCodes,
  loadOverview,
  loadWatchCampaign,
  publishBatch,
  requestExport,
  setAlert,
} from '@/lib/campaigns-ops/watch-server';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'cache-control': 'no-store' } as const;

const incomplete = (body: string) =>
  Response.json(
    { ok: false, title: 'That request is not complete', body, next: 'Nothing was changed. Correct it and try again.', code: null },
    { status: 400, headers: NO_STORE },
  );

const send = ({ status, reply }: { status: number; reply: unknown }) => Response.json(reply, { status, headers: NO_STORE });

export async function GET(request: Request) {
  const disabled = moduleDisabledResponse('more-ops');
  if (disabled) return disabled;
  const session = await adminBffSession(request);
  if (session instanceof Response) return session;
  const params = new URL(request.url).searchParams;
  const exportId = params.get('export');
  if (exportId !== null) {
    const checked = checkDownload({ id: exportId });
    if (!checked.ok) return incomplete(checked.why);
    const answer = await downloadExport(session, checked.input);
    if (!answer.reply.ok) return send(answer);
    const file = answer.reply.data;
    return new Response(file.body, {
      status: 200,
      headers: {
        ...NO_STORE,
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': `attachment; filename="${file.filename.replace(/[^A-Za-z0-9._-]/g, '_')}"`,
      },
    });
  }
  const id = params.get('id');
  if (id !== null) {
    const checked = checkWatchCampaign({ id });
    if (!checked.ok) return incomplete(checked.why);
    return send(await loadWatchCampaign(session, checked.input));
  }
  return send(await loadOverview(session));
}

export async function POST(request: Request) {
  const disabled = moduleDisabledResponse('more-ops');
  if (disabled) return disabled;
  const session = await adminBffSession(request);
  if (session instanceof Response) return session;
  try {
    const body = await readAdminJson(request, 1_048_576);
    switch (body.op) {
      case 'alert': {
        const checked = checkAlert({ kind: body.kind, enabled: body.enabled });
        return checked.ok ? send(await setAlert(session, checked.input)) : incomplete(checked.why);
      }
      case 'generate': {
        const checked = checkGenerate({ campaignId: body.campaignId, reference: body.reference, count: body.count });
        return checked.ok ? send(await generateCodes(session, checked.input)) : incomplete(checked.why);
      }
      case 'import': {
        const checked = checkImport({ campaignId: body.campaignId, reference: body.reference, codes: body.codes });
        return checked.ok ? send(await importCodes(session, checked.input)) : incomplete(checked.why);
      }
      case 'publish': {
        const checked = checkPublish({ batchId: body.batchId });
        return checked.ok ? send(await publishBatch(session, checked.input)) : incomplete(checked.why);
      }
      case 'deactivate': {
        const checked = checkDeactivate({ voucherId: body.voucherId });
        return checked.ok ? send(await deactivateVoucher(session, checked.input)) : incomplete(checked.why);
      }
      case 'export': {
        const checked = checkExport({ campaignId: body.campaignId, dataset: body.dataset, fields: body.fields });
        return checked.ok ? send(await requestExport(session, checked.input)) : incomplete(checked.why);
      }
      default:
        return incomplete('Unknown action.');
    }
  } catch (error) {
    return adminSessionErrorResponse(error);
  }
}
