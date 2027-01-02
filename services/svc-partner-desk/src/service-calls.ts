import type { FastifyInstance, FastifyRequest } from 'fastify';
import { retainRawBody } from '@intafaced/contracts/raw-body';
import { s2sFromEnv } from '@intafaced/contracts/s2s-env';
import { verifyServiceRequest } from '@intafaced/contracts/service-auth-http';
import {
  PARTNER_DESK_CHANGE_GROUP_PAGE,
  PARTNER_DESK_GROUPS_LED,
  PARTNER_DESK_GROUP_BY_CODE,
  PARTNER_DESK_GROUP_OF_ACCOUNT,
  PARTNER_DESK_GROUP_PAGE,
  PARTNER_DESK_JOIN_FROM_APP,
  PARTNER_DESK_LEADERS_PART,
  PARTNER_DESK_LEAVE_FROM_APP,
  PARTNER_DESK_PLACED_ELSEWHERE,
  PARTNER_DESK_START_FROM_APP,
  PARTNER_DESK_TERMS_OF_ACCOUNT,
} from '@intafaced/partner-desk-contract';
import type { z } from 'zod';
import type { Context } from './context.js';
import { deskTermsOf, placedElsewhere } from './domain/elsewhere.js';
import { groupByCode, groupOfAccount, joinFromApp, leaveFromApp } from './domain/in-app.js';
import { changePage, groupsLedBy, pageFor, startFromApp } from './domain/page.js';
import type { PartnerDeskEnv } from './env.js';
import { Refusal } from './errors.js';

type ServiceRecord =
  | typeof PARTNER_DESK_TERMS_OF_ACCOUNT
  | typeof PARTNER_DESK_PLACED_ELSEWHERE
  | typeof PARTNER_DESK_GROUP_BY_CODE
  | typeof PARTNER_DESK_GROUP_OF_ACCOUNT
  | typeof PARTNER_DESK_JOIN_FROM_APP
  | typeof PARTNER_DESK_LEAVE_FROM_APP
  | typeof PARTNER_DESK_LEADERS_PART
  | typeof PARTNER_DESK_GROUPS_LED
  | typeof PARTNER_DESK_START_FROM_APP
  | typeof PARTNER_DESK_GROUP_PAGE
  | typeof PARTNER_DESK_CHANGE_GROUP_PAGE;

/** The calls that INTAFACED's own services make. Without a secret or a keyring in the settings nobody can make them. */
export function serviceCalls(
  app: FastifyInstance,
  ctx: Context,
  parsed: <T extends z.ZodType>(schema: T, value: unknown) => z.output<T>,
): void {
  retainRawBody(app);
  const mayCall = callerCheck(ctx.env);
  app.post(PARTNER_DESK_TERMS_OF_ACCOUNT.path, async (req) => {
    mayCall(PARTNER_DESK_TERMS_OF_ACCOUNT, req);
    const input = parsed(PARTNER_DESK_TERMS_OF_ACCOUNT.input, req.body);
    const account = input.account.toLowerCase();
    return { account, terms: await deskTermsOf(ctx, account, input.at) };
  });
  app.post(PARTNER_DESK_PLACED_ELSEWHERE.path, async (req) => {
    mayCall(PARTNER_DESK_PLACED_ELSEWHERE, req);
    return placedElsewhere(ctx, parsed(PARTNER_DESK_PLACED_ELSEWHERE.input, req.body));
  });
  app.post(PARTNER_DESK_LEADERS_PART.path, async (req) => {
    mayCall(PARTNER_DESK_LEADERS_PART, req);
    parsed(PARTNER_DESK_LEADERS_PART.input, req.body);
    return { usual: ctx.env.PARTNER_DESK_LEADER_SHARE_MAX ?? null };
  });
  app.post(PARTNER_DESK_GROUP_BY_CODE.path, async (req) => {
    mayCall(PARTNER_DESK_GROUP_BY_CODE, req);
    return { group: await groupByCode(ctx, parsed(PARTNER_DESK_GROUP_BY_CODE.input, req.body).code) };
  });
  app.post(PARTNER_DESK_GROUP_OF_ACCOUNT.path, async (req) => {
    mayCall(PARTNER_DESK_GROUP_OF_ACCOUNT, req);
    return { group: await groupOfAccount(ctx, parsed(PARTNER_DESK_GROUP_OF_ACCOUNT.input, req.body).account.toLowerCase()) };
  });
  app.post(PARTNER_DESK_JOIN_FROM_APP.path, async (req) => {
    mayCall(PARTNER_DESK_JOIN_FROM_APP, req);
    const input = parsed(PARTNER_DESK_JOIN_FROM_APP.input, req.body);
    return { group: await joinFromApp(ctx, { ...input, account: input.account.toLowerCase() }) };
  });
  app.post(PARTNER_DESK_LEAVE_FROM_APP.path, async (req) => {
    mayCall(PARTNER_DESK_LEAVE_FROM_APP, req);
    const { account, code } = parsed(PARTNER_DESK_LEAVE_FROM_APP.input, req.body);
    return { group: await leaveFromApp(ctx, { account: account.toLowerCase(), code }) };
  });
  app.post(PARTNER_DESK_GROUPS_LED.path, async (req) => {
    mayCall(PARTNER_DESK_GROUPS_LED, req);
    return { led: await groupsLedBy(ctx, parsed(PARTNER_DESK_GROUPS_LED.input, req.body).account.toLowerCase()) };
  });
  app.post(PARTNER_DESK_START_FROM_APP.path, async (req) => {
    mayCall(PARTNER_DESK_START_FROM_APP, req);
    const input = parsed(PARTNER_DESK_START_FROM_APP.input, req.body);
    return { group: await startFromApp(ctx, { ...input, account: input.account.toLowerCase() }) };
  });
  app.post(PARTNER_DESK_GROUP_PAGE.path, async (req) => {
    mayCall(PARTNER_DESK_GROUP_PAGE, req);
    const { account, code } = parsed(PARTNER_DESK_GROUP_PAGE.input, req.body);
    return pageFor(ctx, { account: account.toLowerCase(), code });
  });
  app.post(PARTNER_DESK_CHANGE_GROUP_PAGE.path, async (req) => {
    mayCall(PARTNER_DESK_CHANGE_GROUP_PAGE, req);
    const input = parsed(PARTNER_DESK_CHANGE_GROUP_PAGE.input, req.body);
    return changePage(ctx, { ...input, account: input.account.toLowerCase() });
  });
}

function callerCheck(env: PartnerDeskEnv): (record: ServiceRecord, req: FastifyRequest) => void {
  const { serviceVerifier: verifier, s2sMode: mode } = s2sFromEnv(env, 'svc-partner-desk');
  return (record, req) => {
    const { service } = verifyServiceRequest(req, {
      verifier,
      mode,
      legacySecret: env.INTERNAL_SERVICE_SECRET,
      bodyBindMode: 'require',
    });
    if (service === null) throw new Refusal('service.required', 'Only a service of INTAFACED can ask this.');
    if (!record.access.callers.some((caller) => caller === service))
      throw new Refusal('service.not_allowed', `${service} has no business here.`);
  };
}
