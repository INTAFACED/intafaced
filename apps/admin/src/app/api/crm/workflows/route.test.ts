import { randomBytes, randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from './route';
import { adminSessionConfig, ADMIN_COOKIE, sealFounderSession, type FounderSession } from '@/lib/founder-session';
const original = { ...process.env },
  now = new Date().toISOString();
const userId = randomUUID(),
  originalId = randomUUID(),
  canonicalId = randomUUID(),
  opportunityId = randomUUID(),
  submissionId = randomUUID();
const session: FounderSession = {
  userId,
  accessToken: 'actual-founder-access-token',
  refreshToken: 'private-refresh',
  issuedAt: now,
  expiresAt: new Date(Date.now() + 600000).toISOString(),
  csrf: randomBytes(32).toString('base64url'),
};
const opportunity = {
  id: opportunityId,
  contactId: canonicalId,
  organisationId: null,
  submissionId,
  ownerUserId: userId,
  revision: 2,
  audience: 'investor',
  stage: 'qualified',
  indicativeContribution: { status: 'undecided' },
  nextAction: { description: 'Review enquiry', dueAt: now },
  closedDisposition: null,
  closingEvidenceRef: null,
  createdAt: now,
  updatedAt: now,
};
const enabled = { status: 'enabled', userId, version: '1', changedAt: now };
function request(path: string, method = 'GET', body?: unknown) {
  return new Request(`https://admin.example${path}`, {
    method,
    headers: {
      cookie: `${ADMIN_COOKIE}=${sealFounderSession(session, adminSessionConfig())}`,
      ...(method === 'POST'
        ? { origin: 'https://admin.example', 'x-intafaced-csrf': session.csrf, 'content-type': 'application/json' }
        : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}
function upstream(values: Record<string, unknown | ((input: Record<string, unknown>) => unknown)>) {
  const fetcher = vi.fn<typeof fetch>(async (url, init) => {
    const path = new URL(String(url)),
      procedure = path.pathname.split('.').at(-1)!;
    const input = init?.method === 'POST' ? JSON.parse(String(init.body)) : JSON.parse(path.searchParams.get('input') ?? '{}');
    const value = procedure === 'operatorStatus' ? enabled : values[procedure];
    return Response.json({ result: { data: typeof value === 'function' ? value(input) : value } });
  });
  vi.stubGlobal('fetch', fetcher);
  return fetcher;
}
beforeEach(() => {
  process.env.ADMIN_ORIGIN = 'https://admin.example';
  process.env.EDGE_URL = 'http://edge:4000';
  process.env.ADMIN_SESSION_SECRET = randomBytes(32).toString('base64url');
  process.env.ADMIN_OPERATOR_TOKEN = 'must-never-be-used';
});
afterEach(() => {
  process.env = { ...original };
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
describe('protected founder CRM workflows', () => {
  it.each(['valid', 'actor', 'submission', 'reference', 'premature_acceptance'] as const)(
    'queue receipt is attributed original-recipient work, never an email acceptance claim: %s',
    async (wrong) => {
      const input = {
          requestId: randomUUID(),
          opportunityId,
          expectedRevision: 2,
          kind: 'information_request',
          staffText: 'Please share more information about your enquiry.',
          reason: 'Founder requests clarification',
        },
        messageId = randomUUID();
      const result = {
        opportunity: { ...opportunity, revision: 3 },
        message: {
          id: messageId,
          opportunityId,
          submissionId: wrong === 'submission' ? randomUUID() : submissionId,
          kind: input.kind,
          staffText: input.staffText,
          actorUserId: wrong === 'actor' ? randomUUID() : userId,
          status: wrong === 'premature_acceptance' ? 'accepted' : 'unconfigured',
          createdAt: now,
          notification: null,
        },
        activity: {
          id: randomUUID(),
          opportunityId,
          sequence: 1,
          kind: 'email_status',
          actor: { kind: 'operator', userId },
          note: 'Message queued: information_request',
          referenceId: wrong === 'reference' ? randomUUID() : messageId,
          occurredAt: now,
        },
      };
      const fetcher = upstream({ queueMessage: result });
      const response = await POST(request('/api/crm/workflows', 'POST', { action: 'queueMessage', input }));
      expect(response.status).toBe(wrong === 'valid' ? 200 : 502);
      expect(JSON.parse(String(fetcher.mock.calls[2]?.[1]?.body))).toEqual(input);
      expect(
        (
          await POST(
            request('/api/crm/workflows', 'POST', {
              action: 'queueMessage',
              input: { ...input, recipientEmail: 'foreign@example.invalid' },
            }),
          )
        ).status,
      ).toBe(400);
    },
  );
});
