import type { FastifyInstance } from 'fastify';
import { AuthError, type Principal } from '@intafaced/auth';
import {
  checkNetworkAccess,
  type ComplianceQueueDispositionRequest,
  type ComplianceQueueItem,
  type ComplianceQueueKind,
} from '@intafaced/config';
import { InvalidControlBodyError, statusForAuthError, type AdminApi } from './admin-api.js';
import type { MatchingOperatorCall, MatchingOperatorPath } from './matching-operator-door.js';
import { DualControlError } from './dual-control.js';
import { ActionApprovalConsumeError, edgeActionPayloadHash, readApprovalIds } from './action-approval-consume.js';
import { evaluateGeoBlock, geoBlockErrorMessage, geoBlockHttpStatus, geoBlockOpsHttpStatus, geoBlockPublicBody } from './geo-block.js';
import { resolveRequestRegion, regionResolutionStatusLine } from './geo-region.js';
import { isTrustedProxyPeerFromEnv } from './trust-proxy.js';
import { resolvedPathname, type KillSwitchState } from './kill-switch.js';
import { isS2sPath, resolve } from './routes.js';
import { describeQuantHonestyDoorStatus } from './quant-honesty-status.js';
import { registerQuantCompositeHonestyRoutes } from './quant-composite-honesty-door.js';
import { registerQuantHonestyRoutes } from './quant-honesty-door.js';
import { registerQuantSurfaceRenderRoutes } from './quant-surface-render-door.js';
import { registerExecutionArbScanConsumerRoutes } from './execution-arb-scan-consumer-door.js';
import { registerExecutionOmsConsumerRoutes } from './execution-oms-consumer-door.js';
import { registerConnectDataLakePersistConsumerRoutes } from './connect-data-lake-persist-consumer-door.js';
import { userCopy } from './user-copy.js';
import { ComplianceQueueUnreadableError } from './compliance-honesty.js';

const QUEUE_KINDS = new Set<ComplianceQueueKind>(['screening_hit', 'kyc_review', 'network_flag', 'manual']);

function geoBlockStatus(region: string) {
  const decision = evaluateGeoBlock({ region });
  return {
    allowed: decision.allowed,
    code: decision.code,
    reason: decision.reason,
    screeningDeclaration: decision.screeningDeclaration,
    screeningConfigured: decision.screeningConfigured,
    listHitCount: decision.listHitCount,
    inventedBlockedList: false as const,
    regionResolved: decision.regionResolved,
    enforcedOnApiPath: true,
  };
}

function parseComplianceDisposition(
  body: {
    status?: string;
    reason?: string;
    partnerRef?: string;
  },
  authenticatedActor: string,
): ComplianceQueueDispositionRequest {
  const status = body.status?.trim();
  if (status === 'pending') return { status: 'pending' };
  if (status === 'cleared') {
    return { status: 'cleared', by: 'operator', actor: authenticatedActor };
  }
  if (status === 'rejected') {
    return { status: 'rejected', by: 'operator', actor: authenticatedActor, reason: body.reason ?? '' };
  }
  if (status === 'partner_cleared') {
    return { status: 'partner_cleared', partnerRef: body.partnerRef ?? '' };
  }
  throw new Error(`compliance disposition status must be pending|cleared|rejected|partner_cleared — got ${JSON.stringify(status)}`);
}

export function registerKillSwitchGuard(app: FastifyInstance, killSwitches: KillSwitchState): void {
  app.addHook('onRequest', async (req, reply) => {
    const pathname = resolvedPathname(req.url);
    if (pathname === null) {
      req.log.warn({ rawUrl: req.url }, 'edge: refused — the path cannot be resolved to one upstream');
      return reply.code(400).send({
        error: userCopy('edge.unresolvable_path'),
        code: 'edge.unresolvable_path',
      });
    }

    if (!pathname.startsWith('/api/')) return;

    const routed = resolve(pathname);
    if (routed && isS2sPath(routed.path, routed.upstream.module)) {
      req.log.warn({ path: pathname, module: routed.upstream.module }, 'edge: refused — service path is not a public door');
      return reply.code(404).send({ error: userCopy('edge.s2s_not_proxied'), code: 'edge.s2s_not_proxied' });
    }

    let decision;
    try {
      decision = killSwitches.decide(pathname, req.method);
    } catch {
      decision = { module: null, refused: true, reason: 'undecidable' as const };
    }

    if (!decision.refused) return;

    if (decision.reason === 'undecidable') {
      req.log.error({ path: pathname }, 'edge: kill-switch check failed — refusing, failing closed');
      return reply
        .code(503)
        .header('retry-after', '30')
        .send({
          error: userCopy('edge.kill_switch_undecidable'),
          code: 'edge.kill_switch_undecidable',
        });
    }

    req.log.warn({ module: decision.module, path: pathname }, 'edge: refused — module killed by operator');
    // 503 with `retry-after`, not 403: this is a temporary operational state, and
    // a client that reads 403 as "you may never do this" will stop retrying once
    // the incident is over.
    //
    // Wave 13: halt codes residual — operatorReason + haltCode so a client never
    // confuses "module killed" with undecidable/network refuse.
    const operatorReason = decision.module != null ? (killSwitches.reasonFor(decision.module) ?? null) : null;
    return reply
      .code(503)
      .header('retry-after', '30')
      .send({
        error: userCopy('edge.module_killed'),
        code: 'edge.module_killed',
        module: decision.module,
        haltCode: decision.reason,
        operatorReason,
      });
  });
}

export function registerGeoBlockGuard(app: FastifyInstance): void {
  let refusals = 0;
  app.addHook('onRequest', async (req, reply) => {
    const pathname = resolvedPathname(req.url);
    if (pathname === null) return;
    if (!pathname.startsWith('/api/')) return;

    const region = resolveRequestRegion({
      defaultRegion: process.env.DEFAULT_REGION ?? 'XX',
      trustProxy: isTrustedProxyPeerFromEnv(process.env.EDGE_TRUST_PROXY, req.socket.remoteAddress),
      geoHeaderName: process.env.EDGE_GEO_COUNTRY_HEADER,
      headers: req.headers as Record<string, string | string[] | undefined>,
    });
    const decision = evaluateGeoBlock({ region: region.region });
    if (!decision.allowed) {
      refusals += 1;
      req.log.warn(
        {
          path: pathname,
          code: decision.code,
          reason: decision.reason,
          declaration: decision.screeningDeclaration,
          refusals,
        },
        'edge: refused — geo-block / empty screening',
      );
      return reply.code(geoBlockHttpStatus(decision)).send(geoBlockPublicBody(decision));
    }
    if (region.refuseCode) {
      return reply.code(403).send({ error: region.note, code: region.refuseCode });
    }
  });
}

export function registerNetworkAccessGuard(app: FastifyInstance): void {
  app.addHook('onRequest', async (req, reply) => {
    const pathname = resolvedPathname(req.url);
    if (pathname === null) return;
    if (!pathname.startsWith('/api/')) return;

    const access = checkNetworkAccess(process.env);
    if (access.allowed) return;

    const edgeCode =
      access.code === 'denied.network_flagged'
        ? 'edge.network_flagged'
        : access.code === 'denied.network_dark'
          ? 'edge.network_dark'
          : 'edge.network_unconfigured';

    req.log.warn(
      { path: pathname, networkCode: access.code, declaration: access.signal.declaration },
      'edge: refused — network signal fail-closed',
    );
    return reply
      .code(503)
      .header('retry-after', '30')
      .send({
        error: userCopy(edgeCode),
        code: edgeCode,
        networkCode: access.code,
        declaration: access.signal.declaration,
      });
  });
}

export function registerAdminRoutes(app: FastifyInstance, admin: AdminApi, matching: MatchingOperatorCall | null = null): void {
  registerQuantHonestyRoutes(app);
  registerQuantSurfaceRenderRoutes(app);
  registerQuantCompositeHonestyRoutes(app);
  registerExecutionArbScanConsumerRoutes(app, (header) => admin.authenticate(header));
  registerExecutionOmsConsumerRoutes(app, (header) => admin.authenticate(header));
  registerConnectDataLakePersistConsumerRoutes(app, (header) => admin.authenticate(header));
  const operator = async (
    header: string | undefined,
    reply: { code: (n: number) => { send: (b: unknown) => unknown } },
    kind: 'module' | 'treasury' | 'lookup',
  ) => {
    try {
      const authenticate = { module: admin.authenticate, treasury: admin.authenticateTreasury, lookup: admin.authenticateLookup }[kind];
      const principal = await authenticate(header);
      return { principal, bearer: header as string };
    } catch (err) {
      if (err instanceof AuthError) {
        reply.code(statusForAuthError(err)).send({ error: err.message, code: err.code });
        return null;
      }
      throw err;
    }
  };

  app.get('/admin/status', async (req, reply) => {
    if (!(await operator(req.headers.authorization, reply, 'module'))) return reply;
    const snap = admin.read();
    const honesty = admin.honesty();
    const ops = admin.opsHonesty();
    const region = resolveRequestRegion({
      defaultRegion: process.env.DEFAULT_REGION ?? 'XX',
      trustProxy: isTrustedProxyPeerFromEnv(process.env.EDGE_TRUST_PROXY, req.socket.remoteAddress),
      geoHeaderName: process.env.EDGE_GEO_COUNTRY_HEADER,
      headers: req.headers as Record<string, string | string[] | undefined>,
    });
    return {
      ok: true,
      service: 'svc-edge',
      controlPlane: 'operator-kill-switch',
      disabledModules: snap.disabledModules,
      disabledCount: snap.disabledModules.length,
      reasons: snap.reasons,
      auditCount: snap.audit.length,
      lastChange: snap.audit[0] ?? null,
      ledgerConfigured: admin.ledgerConfigured(),
      outsideTheDoor: honesty.outsideTheDoor,
      enforceableModules: honesty.enforceableModules,
      killState: honesty.killState,
      liveKillControl: honesty.liveKillControl,
      flagEdgeGateway: honesty.flagEdgeGateway,
      killMutateDualControl: honesty.killMutateDualControl,
      releaseRule: 'reads and cancels pass under a kill; new commitments refuse (503 edge.module_killed)',
      region: {
        code: region.region,
        regionResolved: region.regionResolved,
        source: region.source,
        headerName: region.headerName,
        statusLine: regionResolutionStatusLine(region),
        note: region.note,
      },
      geoBlock: geoBlockStatus(region.region),
      networkSignal: {
        declaration: ops.network.signal.declaration,
        partnerConfigured: ops.network.signal.partnerConfigured,
        kind: ops.network.signal.kind,
        statusLine: ops.network.statusLine,
        accessAllowed: ops.network.access.allowed,
        accessCode: ops.network.access.code,
        summary: ops.network.signal.summary,
        enforcedOnApiPath: true,
      },
      freezeAuthority: {
        soleKey: ops.freeze.soleKey,
        note: ops.freeze.note,
        authorities: ops.freeze.authorities,
        inventTradeFreezeOk: ops.freeze.inventProbes['trade freeze'].ok,
        inventPayFreezeOk: ops.freeze.inventProbes['pay freeze'].ok,
        ledgerPostingOk: ops.freeze.inventProbes['ledger.posting'].ok,
      },
      complianceQueue: {
        empty: ops.complianceQueue.empty,
        pending: ops.complianceQueue.items.length,
        partnerConfigured: ops.complianceQueue.partnerConfigured,
        summary: ops.complianceQueue.summary,
      },
      analytics: {
        replicaConfigured: ops.analytics.replicaConfigured,
        replicaCount: ops.analytics.replicaCount,
        refuse: ops.analytics.refuse,
        surfaceStatus: ops.analytics.surface.status,
        mayLabelLive: ops.analytics.surface.mayLabelLive,
        statusLine: ops.analytics.statusLine,
        etlWatermark: ops.analytics.etlWatermark,
        etlWatermarkAt: ops.analytics.etlWatermarkAt,
        etlNote: ops.analytics.etlNote,
      },
      quantHonesty: describeQuantHonestyDoorStatus(),
    };
  });

  app.get('/admin/compliance/geo-block', async (req, reply) => {
    if (!(await operator(req.headers.authorization, reply, 'module'))) return reply;
    const region = resolveRequestRegion({
      defaultRegion: process.env.DEFAULT_REGION ?? 'XX',
      trustProxy: isTrustedProxyPeerFromEnv(process.env.EDGE_TRUST_PROXY, req.socket.remoteAddress),
      geoHeaderName: process.env.EDGE_GEO_COUNTRY_HEADER,
      headers: req.headers as Record<string, string | string[] | undefined>,
    });
    const decision = evaluateGeoBlock({ region: region.region });
    const status = geoBlockOpsHttpStatus(decision);
    if (status !== 200) {
      return reply.code(status).send({
        ok: false,
        error: geoBlockErrorMessage(decision),
        code: decision.code,
        reason: decision.reason,
        region: decision.region,
        screeningDeclaration: decision.screeningDeclaration,
        screeningConfigured: decision.screeningConfigured,
        inventedBlockedList: false,
        regionResolved: decision.regionResolved,
      });
    }
    return {
      ok: true,
      code: decision.code,
      reason: decision.reason,
      region: decision.region,
      screeningDeclaration: decision.screeningDeclaration,
      screeningConfigured: decision.screeningConfigured,
      listHitCount: decision.listHitCount,
      inventedBlockedList: false,
      regionResolved: decision.regionResolved,
    };
  });

  app.get('/admin/compliance/queue', async (req, reply) => {
    if (!(await operator(req.headers.authorization, reply, 'module'))) return reply;
    try {
      return admin.complianceQueueSnapshot();
    } catch (err) {
      return reply.code(503).send({ error: (err as Error).message, code: 'edge.compliance_queue_unreadable' });
    }
  });

  app.post('/admin/compliance/queue/open', async (req, reply) => {
    const auth = await operator(req.headers.authorization, reply, 'module');
    if (!auth) return reply;

    const body = (req.body ?? {}) as {
      id?: string;
      kind?: string;
      subjectId?: string;
      openedAt?: string;
    };
    const id = typeof body.id === 'string' ? body.id.trim() : '';
    const kind = typeof body.kind === 'string' ? body.kind.trim() : '';
    const subjectId = typeof body.subjectId === 'string' ? body.subjectId.trim() : '';
    if (id === '' || subjectId === '' || !QUEUE_KINDS.has(kind as ComplianceQueueKind)) {
      return reply.code(400).send({
        error: 'id, subjectId, and kind (screening_hit|kyc_review|network_flag|manual) required',
        code: 'edge.invalid_compliance_open',
      });
    }

    const item: ComplianceQueueItem = {
      id,
      kind: kind as ComplianceQueueKind,
      subjectId,
      openedAt: typeof body.openedAt === 'string' && body.openedAt.trim() !== '' ? body.openedAt.trim() : new Date().toISOString(),
    };

    try {
      const queue = admin.openComplianceCase(item);
      req.log.warn({ operator: auth.principal.userId, itemId: id, kind }, 'edge: compliance queue open');
      return queue;
    } catch (err) {
      if (err instanceof ComplianceQueueUnreadableError) {
        return reply.code(503).send({ error: err.message, code: err.code });
      }
      const message = (err as Error).message;
      const conflict = /already open/i.test(message);
      return reply
        .code(conflict ? 409 : 400)
        .send({ error: message, code: conflict ? 'edge.compliance_case_exists' : 'edge.invalid_compliance_open' });
    }
  });

  app.post('/admin/compliance/queue/disposition', async (req, reply) => {
    const auth = await operator(req.headers.authorization, reply, 'module');
    if (!auth) return reply;

    const body = (req.body ?? {}) as {
      itemId?: string;
      status?: string;
      reason?: string;
      partnerRef?: string;
      approvalId?: string;
      operationId?: string;
    };
    const itemId = typeof body.itemId === 'string' ? body.itemId.trim() : '';
    if (itemId === '') {
      return reply.code(400).send({ error: 'itemId required', code: 'edge.invalid_compliance_disposition' });
    }

    let request;
    try {
      request = parseComplianceDisposition(body, auth.principal.userId);
    } catch (err) {
      return reply.code(400).send({ error: (err as Error).message, code: 'edge.invalid_compliance_disposition' });
    }

    try {
      admin.assertComplianceQueueReadable();
    } catch (err) {
      if (err instanceof ComplianceQueueUnreadableError) {
        return reply.code(503).send({ error: err.message, code: err.code });
      }
      throw err;
    }

    let approverId: string | null = null;
    const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
    if (request.status === 'cleared' || request.status === 'rejected') {
      if (reason.length < 12) {
        return reply.code(400).send({
          error: 'A disposition reason of at least 12 characters is required and is stored with the decision.',
          code: 'edge.compliance_reason_required',
        });
      }
      try {
        const ids = readApprovalIds(body);
        const consumed = await admin.consumeApproval(
          {
            approvalId: ids.approvalId,
            operationId: ids.operationId,
            payloadHash: edgeActionPayloadHash('edge.compliance_disposition', { itemId, status: request.status, reason }),
            targetService: 'svc-edge',
            targetId: `disposition:${itemId}`,
            expectedVersion: '1',
          },
          auth.principal,
        );
        if (!consumed.approverId || consumed.approverId === auth.principal.userId) {
          return reply.code(400).send({
            error: 'The approver must be a different person from the operator who runs the disposition.',
            code: 'action_approval.same_person',
          });
        }
        approverId = consumed.approverId;
      } catch (err) {
        if (err instanceof ActionApprovalConsumeError) return reply.code(400).send({ error: err.message, code: err.code });
        return reply.code(400).send({ error: (err as Error).message, code: 'edge.invalid_compliance_disposition' });
      }
    }

    const result = admin.disposeComplianceCase(itemId, request, { approverId, reason: reason || null });
    if (!result.ok) {
      return reply.code(409).send({ error: result.reason, code: result.code, ok: false });
    }
    req.log.warn(
      { operator: auth.principal.userId, itemId, status: result.status, actor: result.actor },
      'edge: compliance queue disposition',
    );
    return { ...result, approverId, queue: admin.complianceQueueSnapshot() };
  });

  app.post('/admin/compliance/queue/intake', async (req, reply) => {
    if (!(await operator(req.headers.authorization, reply, 'module'))) return reply;
    return reply.code(409).send({
      error:
        'No screening subject feed is configured. The geo-block verdict is for this request only, so no compliance case is opened from it.',
      code: 'edge.screening_subject_feed_unconfigured',
    });
  });

  app.get('/admin/compliance/geo-population', async (req, reply) => {
    if (!(await operator(req.headers.authorization, reply, 'module'))) return reply;
    return reply.code(409).send({
      error:
        'Geo-block on this edge is the verdict for this request only. No population screening source is configured, so no region counts are returned.',
      code: 'edge.geo_population_unconfigured',
      scope: 'request',
    });
  });

  app.get('/admin/analytics/warehouse', async (req, reply) => {
    if (!(await operator(req.headers.authorization, reply, 'module'))) return reply;
    return admin.probeWarehouse();
  });

  app.get('/admin/kill-switches', async (req, reply) => {
    if (!(await operator(req.headers.authorization, reply, 'module'))) return reply;
    return admin.read();
  });

  app.post('/admin/kill-switches', async (req, reply) => {
    const auth = await operator(req.headers.authorization, reply, 'module');
    if (!auth) return reply;

    let result;
    try {
      result = await admin.apply(req.body, auth.principal);
    } catch (err) {
      if (err instanceof DualControlError || err instanceof ActionApprovalConsumeError) {
        return reply.code(400).send({ error: err.message, code: err.code });
      }
      return reply.code(400).send({ error: (err as Error).message, code: 'edge.invalid_kill_switch' });
    }

    req.log.warn(
      {
        operator: auth.principal.userId,
        confirmOperatorId: result.confirmOperatorId,
        body: req.body,
        state: result.disabledModules,
        entry: result.audit[0],
      },
      'edge: kill-switch changed',
    );
    return result;
  });

  app.get('/admin/ledger/freeze', async (req, reply) => {
    const auth = await operator(req.headers.authorization, reply, 'treasury');
    if (!auth) return reply;
    const res = await admin.readFreeze(auth.bearer);
    return reply.code(res.status).send(res.body);
  });

  app.post<{ Params: { action: string } }>('/admin/ledger/:action', async (req, reply) => {
    const action = req.params.action;
    if (action !== 'freeze' && action !== 'unfreeze') {
      return reply.code(404).send({ error: 'no route', code: 'edge.no_route' });
    }

    const auth = await operator(req.headers.authorization, reply, 'treasury');
    if (!auth) return reply;

    let res;
    try {
      res = await admin.setFreeze(action === 'freeze', req.body, auth.bearer);
    } catch (err) {
      if (err instanceof ActionApprovalConsumeError) {
        return reply.code(400).send({ error: err.message, code: err.code });
      }
      return reply.code(400).send({ error: (err as Error).message, code: 'edge.invalid_freeze_request' });
    }

    req.log.warn({ operator: auth.principal.userId, action, status: res.status }, 'edge: LEDGER FREEZE state change requested');
    return reply.code(res.status).send(res.body);
  });

  app.get('/admin/ledger/reconcile', async (req, reply) => {
    const auth = await operator(req.headers.authorization, reply, 'treasury');
    if (!auth) return reply;
    const res = await admin.readReconcile();
    return reply.code(res.status).send(res.body);
  });

  app.post('/admin/ledger/reconcile', async (req, reply) => {
    const auth = await operator(req.headers.authorization, reply, 'treasury');
    if (!auth) return reply;
    let res;
    try {
      res = await admin.runReconcile(req.body, auth.bearer);
    } catch (err) {
      if (err instanceof ActionApprovalConsumeError) return reply.code(400).send({ error: err.message, code: err.code });
      return reply.code(400).send({ error: (err as Error).message, code: 'edge.invalid_reconcile_request' });
    }
    req.log.warn({ operator: auth.principal.userId, status: res.status }, 'edge: LEDGER RECONCILE requested');
    return reply.code(res.status).send(res.body);
  });

  app.get('/admin/ledger/reconciliation/controls', async (req, reply) => {
    try {
      await admin.authenticateControlRead(req.headers.authorization);
    } catch (err) {
      if (err instanceof AuthError) return reply.code(statusForAuthError(err)).send({ error: err.message, code: err.code });
      throw err;
    }
    const header = req.headers.authorization;
    if (typeof header !== 'string') return reply.code(401).send({ error: 'An operator token is required', code: 'token.invalid' });
    const res = await admin.listReconciliationControls(header);
    return reply.code(res.status).send(res.body);
  });

  app.post('/admin/ledger/reconciliation/controls/runs', async (req, reply) => {
    try {
      await admin.authenticateControlRead(req.headers.authorization);
    } catch (err) {
      if (err instanceof AuthError) return reply.code(statusForAuthError(err)).send({ error: err.message, code: err.code });
      throw err;
    }
    const header = req.headers.authorization;
    if (typeof header !== 'string') return reply.code(401).send({ error: 'An operator token is required', code: 'token.invalid' });
    let res;
    try {
      res = await admin.listReconciliationControlRuns(req.body, header);
    } catch (err) {
      if (!(err instanceof InvalidControlBodyError)) throw err;
      return reply.code(400).send({ error: err.message, code: 'edge.invalid_reconciliation_control' });
    }
    return reply.code(res.status).send(res.body);
  });

  app.post('/admin/ledger/reconciliation/controls', async (req, reply) => {
    const auth = await operator(req.headers.authorization, reply, 'treasury');
    if (!auth) return reply;
    let res;
    try {
      res = await admin.defineReconciliationControl(req.body, auth.bearer);
    } catch (err) {
      if (!(err instanceof InvalidControlBodyError)) throw err;
      return reply.code(400).send({ error: err.message, code: 'edge.invalid_reconciliation_control' });
    }
    req.log.warn({ operator: auth.principal.userId, status: res.status }, 'edge: LEDGER RECONCILIATION CONTROL define');
    return reply.code(res.status).send(res.body);
  });

  app.post('/admin/ledger/reconciliation/controls/update', async (req, reply) => {
    const auth = await operator(req.headers.authorization, reply, 'treasury');
    if (!auth) return reply;
    let res;
    try {
      res = await admin.updateReconciliationControl(req.body, auth.bearer);
    } catch (err) {
      if (!(err instanceof InvalidControlBodyError)) throw err;
      return reply.code(400).send({ error: err.message, code: 'edge.invalid_reconciliation_control' });
    }
    req.log.warn({ operator: auth.principal.userId, status: res.status }, 'edge: LEDGER RECONCILIATION CONTROL update');
    return reply.code(res.status).send(res.body);
  });

  app.post('/admin/ledger/reconciliation/controls/run', async (req, reply) => {
    const auth = await operator(req.headers.authorization, reply, 'treasury');
    if (!auth) return reply;
    let res;
    try {
      res = await admin.runReconciliationControl(req.body, auth.bearer);
    } catch (err) {
      if (!(err instanceof InvalidControlBodyError)) throw err;
      return reply.code(400).send({ error: err.message, code: 'edge.invalid_reconciliation_control' });
    }
    const ran = req.body as { controlId?: unknown; operationId?: unknown; approvalId?: unknown };
    req.log.warn(
      {
        operator: auth.principal.userId,
        status: res.status,
        controlId: ran.controlId,
        operationId: ran.operationId,
        approvalId: ran.approvalId,
      },
      'edge: LEDGER RECONCILIATION CONTROL run',
    );
    return reply.code(res.status).send(res.body);
  });

  app.get<{ Params: { txId: string } }>('/admin/ledger/transactions/:txId', async (req, reply) => {
    const auth = await operator(req.headers.authorization, reply, 'lookup');
    if (!auth) return reply;
    const res = await admin.lookupTransaction(req.params.txId, auth.bearer);
    return reply.code(res.status).send(res.body);
  });

  app.get<{ Querystring: { businessKey?: unknown } }>('/admin/ledger/trace', async (req, reply) => {
    const auth = await operator(req.headers.authorization, reply, 'lookup');
    if (!auth) return reply;
    const res = await admin.traceBusinessKey(req.query?.businessKey, auth.bearer);
    return reply.code(res.status).send(res.body);
  });

  for (const read of ['transactions', 'accounts', 'stats'] as const) {
    app.get(`/admin/ledger/${read}`, async (req, reply) => {
      const auth = await operator(req.headers.authorization, reply, 'lookup');
      if (!auth) return reply;
      const res = await admin.readLedgerDesk(read, req.query, auth.bearer);
      return reply.code(res.status).send(res.body);
    });
  }

  app.get<{ Params: { accountId: string } }>('/admin/ledger/accounts/:accountId/metadata', async (req, reply) => {
    const auth = await operator(req.headers.authorization, reply, 'lookup');
    if (!auth) return reply;
    const res = await admin.readAccountMetadata(req.params.accountId, auth.bearer);
    return reply.code(res.status).send(res.body);
  });

  for (const write of ['set', 'delete'] as const) {
    app.post<{ Params: { accountId: string } }>(`/admin/ledger/accounts/:accountId/metadata/${write}`, async (req, reply) => {
      const auth = await operator(req.headers.authorization, reply, 'treasury');
      if (!auth) return reply;
      let res;
      try {
        res = await admin.writeAccountMetadata(write, req.params.accountId, req.body, auth.bearer);
      } catch (err) {
        if (!(err instanceof InvalidControlBodyError)) throw err;
        return reply.code(400).send({ error: err.message, code: 'edge.invalid_account_metadata' });
      }
      const sent = req.body as { key?: unknown; approvalId?: unknown } | undefined;
      req.log.warn(
        {
          operator: auth.principal.userId,
          status: res.status,
          accountId: req.params.accountId,
          key: sent?.key,
          approvalId: sent?.approvalId,
        },
        `edge: LEDGER ACCOUNT METADATA ${write}`,
      );
      return reply.code(res.status).send(res.body);
    });
  }

  const matchingUnwired = {
    error: 'MATCHING_URL or EDGE_PRINCIPAL_SECRET is unpublished. This edge does not read the book and does not halt it.',
    code: 'edge.matching_unwired' as const,
  };

  const matchingRegion = (headers: Record<string, string | string[] | undefined>, remoteAddress: string | undefined): string =>
    resolveRequestRegion({
      defaultRegion: process.env.DEFAULT_REGION ?? 'XX',
      trustProxy: isTrustedProxyPeerFromEnv(process.env.EDGE_TRUST_PROXY, remoteAddress),
      geoHeaderName: process.env.EDGE_GEO_COUNTRY_HEADER,
      headers,
    }).region;

  const forwardMatching = async (
    path: MatchingOperatorPath,
    method: 'GET' | 'POST',
    principal: Principal,
    body: unknown,
    reply: { code: (n: number) => { send: (b: unknown) => unknown } },
    region: string,
  ) => {
    if (!matching) return reply.code(503).send(matchingUnwired);
    const res = await matching(path, method, principal, body, region);
    return reply.code(res.status).send(res.body);
  };

  app.get('/admin/matching/in-flight', async (req, reply) => {
    let principal: Principal;
    try {
      principal = await admin.authenticateRead(req.headers.authorization);
    } catch (err) {
      if (err instanceof AuthError) return reply.code(statusForAuthError(err)).send({ error: err.message, code: err.code });
      throw err;
    }
    return forwardMatching(
      '/operator/in-flight',
      'GET',
      principal,
      undefined,
      reply,
      matchingRegion(req.headers as Record<string, string | string[] | undefined>, req.socket.remoteAddress),
    );
  });

  const matchingPost = (adminPath: string, upstream: MatchingOperatorPath) => {
    app.post(adminPath, async (req, reply) => {
      const auth = await operator(req.headers.authorization, reply, 'module');
      if (!auth) return reply;
      return forwardMatching(
        upstream,
        'POST',
        auth.principal,
        req.body,
        reply,
        matchingRegion(req.headers as Record<string, string | string[] | undefined>, req.socket.remoteAddress),
      );
    });
  };
  matchingPost('/admin/matching/halt', '/operator/halt');
  matchingPost('/admin/matching/halt-all', '/operator/halt-all');
  matchingPost('/admin/matching/resume', '/operator/resume');
  matchingPost('/admin/matching/resume-all', '/operator/resume-all');
  matchingPost('/admin/matching/rulebook/check', '/operator/rulebook/check');
  matchingPost('/admin/matching/rulebook/publish', '/operator/rulebook/publish');
}
