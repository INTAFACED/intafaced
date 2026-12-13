import { moduleDisabledResponse } from '@/lib/modules';
import {
  queryWarehouseSurface,
  resolveEtlWatermark,
  resolveWarehouseReplicaConfig,
  type CubeFactRow,
  type WarehouseLagProbe,
  type WarehouseSurfaceResult,
} from '@intafaced/contracts';
import { adminBffGate } from '@/lib/admin-bff-gate';

export const dynamic = 'force-dynamic';

let lagProbe: WarehouseLagProbe | null = null;

export function setWarehouseLagProbeForTests(probe: WarehouseLagProbe | null): void {
  lagProbe = probe;
}

function parseFacts(body: unknown): readonly CubeFactRow[] | null {
  if (body == null || typeof body !== 'object') return null;
  const facts = (body as { facts?: unknown }).facts;
  if (!Array.isArray(facts)) return null;
  return facts as CubeFactRow[];
}

function surfaceResponse(result: WarehouseSurfaceResult): Response {
  const status = result.status === 'ok' ? 200 : result.status === 'empty' ? 200 : result.status === 'refuse' ? 400 : 503;
  return Response.json(result, { status });
}

async function runSurface(facts: readonly CubeFactRow[]): Promise<Response> {
  const etl = resolveEtlWatermark(process.env);
  const resolved = await resolveWarehouseReplicaConfig({
    env: process.env,
    probe: lagProbe,
  });

  if (resolved.status === 'refuse') {
    return Response.json(
      {
        status: 'refuse' as const,
        reason: resolved.reason,
        mayLabelLive: false as const,
        lagSource: 'unknown' as const,
        lagMeasuredAt: null,
        etlWatermark: etl.state,
        etlWatermarkAt: etl.at,
        etlNote: etl.note,
      },
      { status: 400 },
    );
  }

  const result = queryWarehouseSurface({
    replicaConfigured: resolved.replicaConfigured,
    lagSeconds: resolved.lagSeconds,
    lagMeasuredAt: resolved.lagMeasuredAt,
    lagSource: resolved.lagSource,
    facts,
    etlWatermark: etl.state,
    etlWatermarkAt: etl.at,
  });
  return surfaceResponse(result);
}

export async function GET(request: Request) {
  const disabled = moduleDisabledResponse('tools');
  if (disabled) return disabled;
  const gate = await adminBffGate(request);
  if (gate) return gate;
  return runSurface([]);
}

export async function POST(request: Request) {
  const disabled = moduleDisabledResponse('tools');
  if (disabled) return disabled;
  const gate = await adminBffGate(request);
  if (gate) return gate;

  let body: unknown = null;
  try {
    body = await request.json();
  } catch {
    body = null;
  }

  const facts = parseFacts(body) ?? [];
  return runSurface(facts);
}
