import { afterAll, expect, it } from 'vitest';
import { checkAccess } from '@intafaced/config';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts/edge';
import { serviceAuthHeadersForBody } from '@intafaced/contracts/service-auth';
import { procedureCallers } from '@intafaced/contracts/trpc';
import type { DeskRouting } from './desk-routing.js';
import { createSupportHttpApp } from './http-app.js';
import { createSupportRouter } from './router.js';
import { SupportService } from './support-service.js';
import { createTicketKbLoopObserver } from './ticket-kb-loop-observation.js';

const secret = 'support-test-edge-'.repeat(3);
const internal = 'support-test-internal-'.repeat(3);
const serviceName = 'svc-support';
const edgeContext = createEdgeContext({ serviceName, secret });
const loop = createTicketKbLoopObserver();
const support = new SupportService();
// Mount the optional routing procedures too. Refusals must happen before a routing store is needed.
const deps: Parameters<typeof createSupportRouter> = [support, loop, support];
deps[15] = {} as DeskRouting;
const router = createSupportRouter(...deps);
const testAge = { open: true, internalSecret: internal, subjects: {} };
const app = await createSupportHttpApp({ router, edgeContext, serviceName, identitySecret: internal, loop, testAge });
afterAll(() => app.close());

function session(scopes: string[], region = 'DE'): Record<string, string> {
  const userId = scopes.includes('support:ops') ? '44444444-4444-4444-8444-444444444444' : '11111111-1111-4111-8111-111111111111';
  const sid = '22222222-2222-4222-8222-222222222222';
  const raw = encodePrincipal({ sub: userId, userId, sid, scopes, tier: 'basic', mfa: false, expiresAt: new Date('2099-01-01') });
  const signature = signPrincipalHeader(raw, secret, region);
  return { 'x-intafaced-principal': raw, 'x-intafaced-principal-sig': signature, 'x-intafaced-region': region };
}
const customer = ['support:read', 'support:write'];
const staff = [...customer, 'support:ops'];

function group(access: string, type: 'query' | 'mutation', paths: string, hasInput = true) {
  return paths.split(/\s+/).map((path) => ({ path, type, access, hasInput }));
}

const doors = [
  ...group('public', 'mutation', 'guestCreate guestReply guestThread guestVerify kbSearchClick'),
  ...group('public', 'query', 'getKb kbNeedsSignIn kbPopular kbRelated kbSection kbTopic listKb searchKb'),
  ...group('public', 'query', 'contactChannels helpCentre kbLibrary officialChannels safety.mulePolicy', false),
  ...group('support:ops', 'mutation', 'addInternalNote assign attachOps bulkUpdate claim defineRequestField defineRequestForm escalate'),
  ...group('support:ops', 'mutation', 'groupsAddMember groupsRemoveMember groupsSave kbApprove kbPublishDraft kbSaveCategory'),
  ...group('support:ops', 'mutation', 'kbSaveDraft kbSaveSection kbSaveTemplate kbSendBack kbSubmitForReview linkRecord macroSave'),
  ...group('support:ops', 'mutation', 'mergeTickets publishKb recordVerificationCheck requestAccountFreeze requestWithdrawalFreeze'),
  ...group('support:ops', 'mutation', 'responseTargetsSave routingSetMode setAttachmentSettings setContactChannels setHelpCentre'),
  ...group('support:ops', 'mutation', 'setHelpCentreTranslation setKbAudience setProperties setStatus settle signatureSet staffAppoint'),
  ...group('support:ops', 'mutation', 'staffSetAvailability staffSetRouting ticketSetGroup ticketSetRequiredSkill unclaim unpublishKb'),
  ...group('support:ops', 'mutation', 'viewsDelete viewsSave'),
  ...group('support:ops', 'mutation', 'claimNext staffHeartbeat', false),
  ...group('support:ops', 'query', 'accountFreezeRecords accountState attachmentDownloadOps caseFile customerBalance groupsLog'),
  ...group('support:ops', 'query', 'helpCentreTranslations kbDraft kbHistory listAll listQueue macroApply previewMerge propertyChanges'),
  ...group('support:ops', 'query', 'ratingOps ratingSummary readDisclosure staffAvailabilityLog ticketLifecycle ticketLinks'),
  ...group('support:ops', 'query', 'ticketProperties ticketRouting verificationChecks withdrawalFreezeRecords'),
  ...group('support:ops', 'query', 'attachmentStatus bulkPolicy deskScope groupsList kbTemplates macros responseTargets', false),
  ...group('support:ops', 'query', 'routingOverview routingWaiting signature staffAvailabilityPolicy staffList viewsCounts', false),
  ...group('support:ops', 'query', 'viewsList', false),
  ...group('support:read', 'query', 'attachmentDownload createdByRequest events get listComments listMine myLinkedRecords'),
  ...group('support:read', 'query', 'myTicketProperties rating readAccess requestTeam ticketAttachments ticketFieldValues'),
  ...group('support:read', 'query', 'attachmentLimits categories ratedMine requestForms', false),
  ...group('support:write', 'mutation', 'attach close comment create grantRead kbFeedback rate'),
];

// Catches: an unreviewed public route, a missing guard or a mutation exposed as a query can all typecheck.
it('pins the caller and method of every procedure', () => {
  const expected = doors.map(({ path, type, access }) => ({ path, type, caller: access === 'public' ? 'public' : 'scope' }));
  expect(procedureCallers(router)).toEqual(expected.sort((a, b) => a.path.localeCompare(b.path)));
});

// Catches: the scope label alone cannot distinguish a desk action from a customer action.
it.each(doors)('$path enforces $access before parsing input', async ({ path, type, access, hasInput }) => {
  const url = '/trpc/' + path;
  const send = (headers: Record<string, string>) =>
    type === 'query'
      ? app.inject({ url: url + '?input=7', headers })
      : app.inject({ method: 'POST', url, headers: { ...headers, 'content-type': 'application/json' }, payload: '7' });
  if (access !== 'public') {
    for (const headers of [{}, serviceAuthHeadersForBody('svc-notify', internal, type === 'query' ? '' : '7')])
      expect((await send(headers)).statusCode).toBe(401);
    for (const scopes of [[], staff.filter((s) => s !== access)]) {
      const response = await send(session(scopes));
      expect(response.statusCode).toBe(403);
      expect(response.json().error.message).toBe(`Scope "${access}" is required`);
    }
    if (access === 'support:ops') expect((await send(session(customer, 'US'))).statusCode).toBe(403);
  }
  const headers = access === 'public' ? {} : session(access === 'support:ops' ? staff : customer);
  if (hasInput) expect((await send(headers)).statusCode).toBe(400);
  else if (access === 'public' || path === 'categories' || path === 'bulkPolicy') expect((await send(headers)).statusCode).toBe(200);
});

// Catches: a desk caller must not choose whose account to read by adding a field to an otherwise valid request.
it('derives the account from the ticket', async () => {
  const ticketId = '22222222-2222-4222-8222-222222222222';
  const input = JSON.stringify({ ticketId, userId: '11111111-1111-4111-8111-111111111111' });
  const response = await app.inject({ url: '/trpc/accountState', query: { input }, headers: session(staff) });
  expect(response.statusCode).toBe(400);
});

// Catches: the support policy can reopen a closed region or the edge can accept a changed region on a signed request.
it('denies US access in the module policy and rejects a relabelled US session', async () => {
  const headers = session(customer, 'US');
  const { region } = edgeContext({ headers });
  const decision = checkAccess({ module: 'support', plane: 'fiat', region, kycTier: 'basic' });
  expect(decision).toMatchObject({ allowed: false, code: 'denied.screening_unconfigured' });
  const response = await app.inject({ url: '/trpc/categories', headers: { ...headers, 'x-intafaced-region': 'DE' } });
  expect(response.statusCode).toBe(401);
});

// Catches: a service signature alone must not let the public edge age guest links.
it('refuses the edge on the internal test route', async () => {
  const send = (service: string) => {
    const headers = { ...serviceAuthHeadersForBody(service, internal, '{}'), 'content-type': 'application/json' };
    return app.inject({ method: 'POST', url: '/internal/test/age', payload: '{}', headers });
  };
  expect((await send('svc-edge')).statusCode).toBe(401);
  expect((await send('svc-notify')).json().error).toBe('test_age.invalid');
});

// Catches: a probe can require a session or claim settlement or identity access without proof.
it('keeps health and readiness public and honest across desk calls', async () => {
  for (const headers of [{}, session([]), session(customer), session(staff)]) {
    const health = await app.inject({ url: '/health', headers });
    const ready = await app.inject({ url: '/ready', headers });
    expect(health.statusCode).toBe(200);
    expect(health.json()).toMatchObject({ ok: true, service: serviceName, identityGroundingWired: false, identitySecretSet: true });
    expect(ready.statusCode).toBe(200);
    expect(ready.json()).toMatchObject({ ready: true, canSettle: false, store: { code: 'support.store_unprobed' } });
    expect(ready.json().identity.code).toBe('support.identity_grounding_unprobed');
  }
});
// Measured before the change (#19432).
