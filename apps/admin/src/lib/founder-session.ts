import { createCipheriv, createDecipheriv, randomBytes, timingSafeEqual } from 'node:crypto';
import { isExplicitDevOrTest } from '@intafaced/config';
import { accountOperatorEntitlementSchema } from '@intafaced/contracts';
import { staffTestStatusSchema } from '@intafaced/contracts/identity-staff';
import { CONSOLE_READ_ONLY } from '@intafaced/contracts/ops-console-mode';
import {
  replyAccepted,
  type ProcedureInput,
  type ProcedureOutput,
  type ProcedureRecord,
  type TrpcTransport,
} from '@intafaced/contracts/procedure';
import { loadConsoleMode } from '@/lib/console-mode/read';
import { staffReadAreasOf, type OperatorAccess } from '@/lib/operator-access';
import { IDENTITY_ACCOUNT_CONTROLS_OPERATOR_STATUS } from '@intafaced/contracts/identity-account-controls-procedures';
import { IDENTITY_STAFF_TEST_STATUS } from '@intafaced/contracts/identity-staff-test-status-procedures';
import { IDENTITY_AUTH_LOGOUT } from '@intafaced/contracts/identity-auth-procedures';

export const ADMIN_COOKIE = '__Host-intafaced-admin';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const DEVICE_FLOW_ID = UUID;
export const DEVICE_FLOW_SECRET = /^[A-Za-z0-9_-]{16,128}$/;
const MAX_SESSION_MS = 4 * 60 * 60 * 1000;

export interface FounderSession {
  userId: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: string;
  issuedAt: string;
  csrf: string;
}

export interface AdminSessionConfig {
  origin: string;
  edgeUrl: string;
  key: Buffer;
}

export interface DeviceAuthorisation {
  flowId: string;
  secret: string;
  expiresAt: string;
  mailed: boolean;
}

export class AdminSessionError extends Error {
  constructor(
    public readonly code: string,
    public readonly status: number,
    public readonly upstream?: string,
    public readonly deviceAuthorisation?: DeviceAuthorisation,
  ) {
    super(code);
  }
}

export function deviceAuthorisationOf(body: unknown): DeviceAuthorisation | undefined {
  if (upstreamCodeOf(body) !== 'auth.device_authorisation_required') return undefined;
  const root = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const error = root.error && typeof root.error === 'object' ? (root.error as Record<string, unknown>) : {};
  const json = error.json && typeof error.json === 'object' ? (error.json as Record<string, unknown>) : error;
  const data = json.data && typeof json.data === 'object' ? (json.data as Record<string, unknown>) : {};
  const d =
    data.deviceAuthorisation && typeof data.deviceAuthorisation === 'object' ? (data.deviceAuthorisation as Record<string, unknown>) : null;
  if (
    !d ||
    typeof d.flowId !== 'string' ||
    !DEVICE_FLOW_ID.test(d.flowId) ||
    typeof d.secret !== 'string' ||
    !DEVICE_FLOW_SECRET.test(d.secret) ||
    typeof d.expiresAt !== 'string' ||
    !Number.isFinite(Date.parse(d.expiresAt)) ||
    typeof d.mailed !== 'boolean'
  )
    return undefined;
  return { flowId: d.flowId, secret: d.secret, expiresAt: d.expiresAt, mailed: d.mailed };
}

const ADMIN_DEVICE_COOKIE = '__Host-intafaced-admin-device';
const DEVICE_COOKIE_MAX_AGE_SECONDS = 400 * 86_400;
export function adminDeviceKey(cookieHeader: string | null): { key: string; cookie: string } {
  const values = (cookieHeader ?? '')
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part.startsWith(`${ADMIN_DEVICE_COOKIE}=`))
    .map((part) => part.slice(ADMIN_DEVICE_COOKIE.length + 1));
  const held = values.length === 1 && /^[A-Za-z0-9_-]{32,128}$/.test(values[0]!) ? values[0]! : null;
  const key = held ?? randomBytes(32).toString('base64url');
  return {
    key,
    cookie: `${ADMIN_DEVICE_COOKIE}=${key}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${DEVICE_COOKIE_MAX_AGE_SECONDS}`,
  };
}

const UPSTREAM_CODE = /^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+$/;
const EMBEDDED_CODE = /\b(ops\.crm\.[a-z][a-z0-9_]*)\b/;
export function upstreamCodeOf(body: unknown): string | null {
  const root = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const error = root.error && typeof root.error === 'object' ? (root.error as Record<string, unknown>) : {};
  const json = error.json && typeof error.json === 'object' ? (error.json as Record<string, unknown>) : error;
  const data = json.data && typeof json.data === 'object' ? (json.data as Record<string, unknown>) : {};
  const cause = data.cause && typeof data.cause === 'object' ? (data.cause as Record<string, unknown>) : {};
  for (const candidate of [root.intafacedCode, json.intafacedCode, data.appCode, root.code, json.message, root.message, cause.code]) {
    if (typeof candidate !== 'string' || candidate.length > 120) continue;
    if (UPSTREAM_CODE.test(candidate)) return candidate;
    const embedded = EMBEDDED_CODE.exec(candidate)?.[1];
    if (embedded) return embedded;
  }
  return null;
}

export function adminSessionConfig(env: Record<string, string | undefined> = process.env): AdminSessionConfig {
  try {
    const origin = new URL(env.ADMIN_ORIGIN ?? '');
    const edge = new URL(env.EDGE_URL ?? '');
    const secret = env.ADMIN_SESSION_SECRET ?? '';
    if (!/^[A-Za-z0-9_-]{43}$/.test(secret)) throw new Error();
    const key = Buffer.from(secret, 'base64url');
    if (key.length !== 32 || key.toString('base64url') !== secret) throw new Error();
    if (origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) throw new Error();
    const local = ['localhost', '127.0.0.1'].includes(origin.hostname) && ['dev', 'test'].includes(env.APP_ENV ?? '');
    if (origin.protocol !== 'https:' && !(local && origin.protocol === 'http:')) throw new Error();
    if (!['http:', 'https:'].includes(edge.protocol) || edge.username || edge.password || edge.search || edge.hash) throw new Error();
    return { origin: origin.origin, edgeUrl: edge.href.replace(/\/$/, ''), key };
  } catch {
    throw new AdminSessionError('admin.session_unconfigured', 503);
  }
}

function validSession(value: unknown, now: Date): value is FounderSession {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  if (Object.keys(row).sort().join(',') !== 'accessToken,csrf,expiresAt,issuedAt,refreshToken,userId') return false;
  if (typeof row.userId !== 'string' || !UUID.test(row.userId)) return false;
  if (typeof row.accessToken !== 'string' || row.accessToken.length < 1 || row.accessToken.length > 2600) return false;
  if (typeof row.refreshToken !== 'string' || row.refreshToken.length < 1 || row.refreshToken.length > 256) return false;
  if (typeof row.csrf !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(row.csrf)) return false;
  if (typeof row.expiresAt !== 'string' || typeof row.issuedAt !== 'string') return false;
  const issued = Date.parse(row.issuedAt);
  const expires = Date.parse(row.expiresAt);
  return (
    Number.isFinite(issued) &&
    Number.isFinite(expires) &&
    issued <= now.getTime() &&
    expires > now.getTime() &&
    expires > issued &&
    expires - issued <= MAX_SESSION_MS
  );
}

export function sealFounderSession(session: FounderSession, config: AdminSessionConfig, now: Date = new Date()): string {
  if (!validSession(session, now)) throw new AdminSessionError('admin.session_invalid', 401);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', config.key, iv);
  cipher.setAAD(Buffer.from(`${ADMIN_COOKIE}\n${config.origin}\nv1`));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(session), 'utf8'), cipher.final()]);
  const encoded = Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64url');
  if (encoded.length > 3800) throw new AdminSessionError('admin.session_too_large', 502);
  return encoded;
}

export function openFounderSession(cookieHeader: string | null, config: AdminSessionConfig, now: Date = new Date()): FounderSession {
  try {
    const values = (cookieHeader ?? '')
      .split(';')
      .map((part) => part.trim())
      .filter((part) => part.startsWith(`${ADMIN_COOKIE}=`));
    if (values.length !== 1) throw new Error();
    const encoded = values[0]!.slice(ADMIN_COOKIE.length + 1);
    if (encoded.length > 3800 || !/^[A-Za-z0-9_-]+$/.test(encoded)) throw new Error();
    const bytes = Buffer.from(encoded, 'base64url');
    if (bytes.length < 29 || bytes.toString('base64url') !== encoded) throw new Error();
    const decipher = createDecipheriv('aes-256-gcm', config.key, bytes.subarray(0, 12));
    decipher.setAuthTag(bytes.subarray(12, 28));
    decipher.setAAD(Buffer.from(`${ADMIN_COOKIE}\n${config.origin}\nv1`));
    const payload: unknown = JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8'));
    if (!validSession(payload, now)) throw new Error();
    return payload;
  } catch {
    throw new AdminSessionError('admin.session_required', 401);
  }
}

export function assertAdminOrigin(request: Request, config: AdminSessionConfig, mutation: boolean): void {
  const expected = new URL(config.origin);
  const requestUrl = new URL(request.url);
  const host = request.headers.get('host');
  const forwardedProtocol = request.headers.get('x-forwarded-proto');
  const expectedProtocol = expected.protocol.slice(0, -1);
  const invalidProtocol = forwardedProtocol !== null && forwardedProtocol !== expectedProtocol;
  let authorityMatches = requestUrl.origin === config.origin;
  if (host !== null) {
    const protocol = forwardedProtocol ?? requestUrl.protocol.slice(0, -1);
    authorityMatches = host.toLowerCase() === expected.host && protocol === expectedProtocol;
  }
  if (!authorityMatches || invalidProtocol || request.headers.get('sec-fetch-site') === 'cross-site') {
    throw new AdminSessionError('admin.session_origin', 403);
  }
  if (mutation && request.headers.get('origin') !== config.origin) throw new AdminSessionError('admin.session_origin', 403);
}

export function assertAdminCsrf(request: Request, session: FounderSession): void {
  const actual = Buffer.from(request.headers.get('x-intafaced-csrf') ?? '');
  const expected = Buffer.from(session.csrf);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw new AdminSessionError('admin.session_csrf', 403);
}

export const AUTHORITY_RETRY_BUDGET_MS = 15_000;
const AUTHORITY_RETRY_MAX_WAIT_MS = 2_000;
const AUTHORITY_MAX_ATTEMPTS = 8;

function authorityRetryWait(method: 'GET' | 'POST', response: Response, body: unknown): number | null {
  if (method !== 'GET' || response.status !== 503 || upstreamCodeOf(body) !== 'edge.authority_unavailable') return null;
  const seconds = Number(response.headers.get('retry-after'));
  return Number.isFinite(seconds) && seconds >= 0 ? Math.min(seconds * 1000, AUTHORITY_RETRY_MAX_WAIT_MS) : 1000;
}

async function founderEdgeAttempt(url: string, init: RequestInit): Promise<{ response: Response; body: unknown }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const controller = new AbortController();
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new AdminSessionError('admin.upstream_unavailable', 503));
      controller.abort();
    }, 5000);
  });
  try {
    return await Promise.race([
      (async () => {
        const upstream = await fetch(url, { ...init, signal: controller.signal });
        return { response: upstream, body: (await upstream.json().catch(() => null)) as unknown };
      })(),
      deadline,
    ]);
  } catch {
    throw new AdminSessionError('admin.upstream_unavailable', 503);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export async function founderEdgeCall(
  config: AdminSessionConfig,
  module: 'identity' | 'ops' | 'trade' | 'pay',
  procedure: string,
  method: 'GET' | 'POST',
  input: unknown,
  accessToken?: string,
  signIn?: { userAgent: string | null },
): Promise<unknown> {
  const query = method === 'GET' ? `?input=${encodeURIComponent(JSON.stringify(input ?? {}))}` : '';
  const url = `${config.edgeUrl}/api/${module}/trpc/${procedure}${query}`;
  const init: RequestInit = {
    method,
    headers: {
      accept: 'application/json',
      ...(method === 'POST' ? { 'content-type': 'application/json' } : {}),
      ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
      ...(signIn?.userAgent ? { 'user-agent': signIn.userAgent.slice(0, 512) } : {}),
    },
    ...(method === 'POST' ? { body: JSON.stringify(input ?? {}) } : {}),
    cache: 'no-store',
    redirect: 'error',
  };
  const started = Date.now();
  let { response, body } = await founderEdgeAttempt(url, init);
  for (let attempt = 1; attempt < AUTHORITY_MAX_ATTEMPTS; attempt += 1) {
    const wait = authorityRetryWait(method, response, body);
    if (wait === null || Date.now() + wait - started >= AUTHORITY_RETRY_BUDGET_MS) break;
    await new Promise((resolve) => setTimeout(resolve, wait));
    ({ response, body } = await founderEdgeAttempt(url, init));
  }
  if (!response.ok)
    throw new AdminSessionError(
      response.status === 401 || response.status === 403 ? 'admin.authority_refused' : 'admin.upstream_refused',
      response.status >= 400 && response.status < 600 ? response.status : 502,
      upstreamCodeOf(body) ?? undefined,
      signIn ? deviceAuthorisationOf(body) : undefined,
    );
  if (!body || typeof body !== 'object' || !('result' in body)) throw new AdminSessionError('admin.upstream_invalid', 502);
  const result = (body as { result?: { data?: unknown } }).result;
  if (!result || typeof result !== 'object' || Array.isArray(result) || !('data' in result))
    throw new AdminSessionError('admin.upstream_invalid', 502);
  const data = result.data;
  return data && typeof data === 'object' && 'json' in data ? (data as { json: unknown }).json : data;
}

type EdgeRecord = ProcedureRecord & TrpcTransport & { readonly module: 'identity' | 'ops' | 'trade' | 'pay' };

export async function founderEdgeRecordCall<R extends EdgeRecord>(
  config: AdminSessionConfig,
  record: R,
  input: ProcedureInput<R>,
  accessToken?: string,
  signIn?: { userAgent: string | null },
): Promise<ProcedureOutput<R>> {
  const raw = await founderEdgeCall(
    config,
    record.module,
    record.path,
    record.kind === 'query' ? 'GET' : 'POST',
    input,
    accessToken,
    signIn,
  );
  const parsed = record.output.safeParse(raw);
  if (!parsed.success || !replyAccepted(record, parsed.data)) throw new AdminSessionError('admin.upstream_invalid', 502);
  return parsed.data as ProcedureOutput<R>;
}

export function founderEdgeRecordSend<R extends EdgeRecord>(
  config: AdminSessionConfig,
  record: R,
  input: unknown,
  signIn?: { userAgent: string | null },
): Promise<unknown> {
  return founderEdgeCall(config, record.module, record.path, record.kind === 'query' ? 'GET' : 'POST', input, undefined, signIn);
}

export async function founderEdgeRecordRead<R extends EdgeRecord>(
  config: AdminSessionConfig,
  record: R,
  input: ProcedureInput<R>,
  accessToken?: string,
): Promise<ProcedureOutput<R> | undefined> {
  const raw = await founderEdgeCall(config, record.module, record.path, record.kind === 'query' ? 'GET' : 'POST', input, accessToken);
  const parsed = record.output.safeParse(raw);
  return parsed.success && replyAccepted(record, parsed.data) ? (parsed.data as ProcedureOutput<R>) : undefined;
}

export async function assertCurrentFounder(
  session: FounderSession,
  config: AdminSessionConfig,
  env: Record<string, string | undefined> = process.env,
): Promise<OperatorAccess> {
  const raw = await founderEdgeRecordRead(config, IDENTITY_ACCOUNT_CONTROLS_OPERATOR_STATUS, {}, session.accessToken);
  const status = accountOperatorEntitlementSchema.safeParse(raw);
  if (!status.success) throw new AdminSessionError('admin.upstream_invalid', 502);
  if (status.data.status === 'enabled' && status.data.userId === session.userId) return { kind: 'founder' };
  if (
    (status.data.status === 'not_operator' || status.data.status === 'unconfigured') &&
    status.data.userId === session.userId &&
    isExplicitDevOrTest(env.APP_ENV)
  ) {
    const staff = staffTestStatusSchema.safeParse(
      await founderEdgeRecordRead(config, IDENTITY_STAFF_TEST_STATUS, undefined, session.accessToken),
    );
    if (staff.success && staff.data.userId === session.userId && staff.data.role !== null)
      return { kind: 'staff', readAreas: staffReadAreasOf(session.accessToken) };
  }
  if (status.data.status === 'unconfigured') throw new AdminSessionError('admin.founders_unconfigured', 503);
  throw new AdminSessionError('admin.founder_required', 403);
}

const READ_ONLY_EXEMPT_PATHS: readonly { readonly path: string; readonly prefix: boolean }[] = [
  { path: '/api/console-mode', prefix: true },
  { path: '/api/ledger-freeze', prefix: true },
  { path: '/api/kill-switch', prefix: true },
  { path: '/api/pay-halts', prefix: true },
  { path: '/api/trade-ops/kill-switch', prefix: true },
  { path: '/api/accounts', prefix: false },
];

async function assertConsoleWritable(request: Request, session: FounderSession, config: AdminSessionConfig): Promise<void> {
  const path = new URL(request.url).pathname;
  if (READ_ONLY_EXEMPT_PATHS.some((door) => path === door.path || (door.prefix && path.startsWith(`${door.path}/`)))) return;
  const { view } = await loadConsoleMode({ session, config });
  if (view.kind === 'read' && view.mode.readOnly) throw new AdminSessionError(CONSOLE_READ_ONLY, 423);
}

export async function authorizeAdminRequest(
  request: Request,
): Promise<{ session: FounderSession; config: AdminSessionConfig; operator: OperatorAccess }> {
  const config = adminSessionConfig();
  const mutation = !['GET', 'HEAD', 'OPTIONS'].includes(request.method);
  assertAdminOrigin(request, config, mutation);
  const session = openFounderSession(request.headers.get('cookie'), config);
  if (mutation) assertAdminCsrf(request, session);
  const operator = await assertCurrentFounder(session, config);
  if (mutation) await assertConsoleWritable(request, session, config);
  return { session, config, operator };
}

export function adminSessionErrorResponse(error: unknown): Response {
  const known = error instanceof AdminSessionError ? error : new AdminSessionError('admin.request_failed', 500);
  return Response.json(
    {
      code: known.code,
      ...(known.upstream ? { upstream: known.upstream } : {}),
      ...(known.deviceAuthorisation ? { deviceAuthorisation: known.deviceAuthorisation } : {}),
    },
    { status: known.status, headers: { 'cache-control': 'no-store' } },
  );
}

export function founderCookie(value: string, maxAge: number): string {
  return `${ADMIN_COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${Math.max(0, Math.floor(maxAge))}`;
}

function newFounderSession(value: unknown, now: Date = new Date()): FounderSession {
  if (!value || typeof value !== 'object') throw new AdminSessionError('admin.upstream_invalid', 502);
  const row = value as Record<string, unknown>;
  const session = {
    userId: row.userId,
    accessToken: row.accessToken,
    refreshToken: row.refreshToken,
    expiresAt: row.expiresAt,
    issuedAt: now.toISOString(),
    csrf: randomBytes(32).toString('base64url'),
  };
  if (!validSession(session, now)) throw new AdminSessionError('admin.upstream_invalid', 502);
  return session;
}

export async function founderSignedIn(raw: unknown, config: AdminSessionConfig, deviceCookie: string): Promise<Response> {
  const session = newFounderSession(raw);
  try {
    await assertCurrentFounder(session, config);
  } catch (error) {
    await founderEdgeRecordCall(config, IDENTITY_AUTH_LOGOUT, { refreshToken: session.refreshToken }).catch(() => undefined);
    throw error;
  }
  const headers = new Headers({ 'cache-control': 'no-store' });
  headers.append('set-cookie', founderCookie(sealFounderSession(session, config), (Date.parse(session.expiresAt) - Date.now()) / 1000));
  headers.append('set-cookie', deviceCookie);
  return Response.json({ userId: session.userId, expiresAt: session.expiresAt, csrf: session.csrf }, { headers });
}
