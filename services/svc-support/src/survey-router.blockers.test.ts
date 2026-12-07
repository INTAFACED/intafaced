import { describe, expect, it } from 'vitest';
import { issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import { SUPPORT_SURVEY_EMAIL_DELIVERY, type Context } from '@intafaced/contracts';
import { MemoryStaffBook } from './desk-staff.js';
import { createSupportRouter } from './router.js';
import { founderApproves, withApprovalIds } from './survey-approval.fixture.js';
import { MemorySupportStore } from './store.js';
import { SupportService } from './support-service.js';
import { MemorySurveyBook } from './survey-settings.js';

/** SP-csat-02 review fixes: codes in the contracts refusal enum, the refusal code on cause (message is the code until catalog copy lands), vendor.email NotConnected surfaced. */
const authConfig = {
  secret: 'a-support-survey-blockers-test-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};
const LEAD = '33333333-3333-4333-8333-333333333333';
const AT = '2026-10-22T04:00:00.000Z';
const config = {
  scale: { min: 1, max: 5, labels: [] },
  followUp: null,
  sendAfterMinutes: 30,
  channels: ['in_app'],
  requestTypes: ['question'],
} as const;

async function lead() {
  const staff = new MemoryStaffBook();
  await staff.appoint({ userId: LEAD, role: 'lead', by: LEAD, at: AT });
  const support = new SupportService(new MemorySupportStore(), undefined, undefined, staff);
  const router = createSupportRouter(
    support,
    undefined,
    undefined,
    support,
    undefined,
    undefined,
    new MemorySurveyBook(undefined, null),
    founderApproves(),
  );
  const { token } = await issueAccessToken(
    { userId: LEAD, sessionId: '66666666-6666-4666-8666-666666666666', scopes: ['support:ops', 'support:read'], tier: 'none', mfa: true },
    authConfig,
  );
  const ctx: Context = { principal: await verifyAccessToken(token, authConfig), service: null, region: 'DE', requestId: 'req-b' };
  return withApprovalIds(router.createCaller(ctx));
}

describe('survey review fixes (SP-csat-02)', () => {
  it('list and configure surface vendor.email as NotConnected', async () => {
    const as = await lead();
    const s = await as.configureSurvey({ surveyId: null, expectedRevision: 0, config: config as never, reason: 'Owner set it' });
    expect(s.emailDelivery).toEqual({ status: 'not_connected', notConnected: 'vendor.email' });
    expect((await as.surveys()).emailDelivery).toEqual(SUPPORT_SURVEY_EMAIL_DELIVERY);
  });
});
