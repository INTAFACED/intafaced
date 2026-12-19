import type { Sql } from 'postgres';
import { z } from 'zod';
import { anyScopeProcedure, router, signedInProcedure, TRPCError } from '@intafaced/contracts/trpc';
import { defaultDisputeCaseStore, type DisputeCaseStore } from '../fraud/dispute-case.js';
import type { FounderAuthority } from '../founder-authority.js';
import { founderProcedure } from '../namespaces/founder-procedure.js';
import { ActivityFeed } from './activity.js';
import { CustomerDirectory } from './customers.js';
import { DisputeOpsService } from './disputes.js';
import { EVIDENCE_UPLOAD_OFF, type DisputeEvidenceGate } from './dispute-evidence-policy.js';
import { MerchantOpsError, wrapOps } from './errors.js';
import { InvoiceService, type InvoiceLinkPort } from './invoices.js';
import { ExportService, type ExportDeps } from './exports.js';
import { MerchantActivationView } from './activation.js';
import { MerchantKybView } from './kyb.js';
import { NotificationService } from './notifications.js';
import {
  ReceiptBrandingService,
  ReceiptPrecisionInvalid,
  ReceiptPrecisionUnset,
  STATUS_EMAIL_KINDS,
  StatusEmailNotConnected,
  type ReceiptAssetPlaces,
} from './receipt-branding.js';
import { OperatorNotes } from './notes.js';
import { PayoutList } from './payouts.js';
import { reportOptions, zonedFilters } from './merchant-disp-bill-rep-report-options.js';
import { merchantRiskPolicy } from './merchant-disp-bill-rep-risk-policy.js';
import { DISPUTE_REASON_CATEGORIES, DisputeEvidenceDraft, disputeGuidance } from './merchant-disp-bill-rep-evidence-draft.js';
import { readDisputeFunds, type DisputeFundsLedger } from './merchant-disp-bill-rep-dispute-funds.js';
import { isInteractivePrincipal, resolveMerchantCaller } from './roles.js';
import { MerchantSecurity } from './security.js';
import { permissionCatalogue, refuseBuiltInRoleEdit } from './merchant-plat-org-permission-catalogue.js';
import { TeamService } from './team.js';
import { type TeamEmailInviteLimit } from './team-email.js';
import { WebhookOps, type WebhookRetryLimit, type WebhookSettings } from './webhooks.js';
import type { WebhookResolver } from '../webhook-url-guard.js';
import { ownMerchantRead } from '../own-merchant-read.js';
import { membershipExit, PAY_OR_ONBOARD, teamMemberCheck } from '../team-member-write.js';
import {
  id,
  PAY_FOUNDER_ADMIN_OPS_NOTES_ADD,
  PAY_FOUNDER_ADMIN_OPS_NOTES_RETRACT,
  PAY_FOUNDER_ADMIN_OPS_NOTES_LIST,
} from '@intafaced/contracts/pay-founder-admin-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { payRefusal } from '../record-refusal.js';
import {
  PAY_MERCHANT_OPS_CUSTOMERS_SERIES,
  PAY_MERCHANT_OPS_ACTIVATION_GET,
  PAY_MERCHANT_OPS_EXPORTS_CREATE,
  PAY_MERCHANT_OPS_TEAM_DECLINE_INVITE,
  PAY_MERCHANT_OPS_TEAM_ME,
  PAY_MERCHANT_OPS_DISPUTES_GET_EVIDENCE,
  PAY_MERCHANT_OPS_CUSTOMERS_SUMMARY,
  PAY_MERCHANT_OPS_KYB_CURRENT,
  PAY_MERCHANT_OPS_TEAM_MY_INVITATIONS,
  PAY_MERCHANT_OPS_TEAM_ACCEPT_INVITE,
  PAY_MERCHANT_OPS_NOTIFICATIONS_UNREAD_COUNT,
  PAY_MERCHANT_OPS_NOTIFICATIONS_PREFERENCES_LIST,
  PAY_MERCHANT_OPS_NOTIFICATIONS_PREFERENCES_SET,
  PAY_MERCHANT_OPS_WEBHOOKS_HEALTH,
  PAY_MERCHANT_OPS_WEBHOOKS_DELIVERIES_ATTEMPTS,
  PAY_MERCHANT_OPS_WEBHOOKS_POLICY,
  PAY_MERCHANT_OPS_WEBHOOKS_GUIDE,
  PAY_MERCHANT_OPS_ACTIVITY_LIST,
  PAY_MERCHANT_OPS_TEAM_LIST,
  PAY_MERCHANT_OPS_KYB_HISTORY,
  PAY_MERCHANT_OPS_TEAM_HISTORY,
  PAY_MERCHANT_OPS_EXPORTS_LIST,
  PAY_MERCHANT_OPS_EXPORTS_DOWNLOAD,
  PAY_MERCHANT_OPS_NOTIFICATIONS_LIST,
  PAY_MERCHANT_OPS_NOTIFICATIONS_PREFERENCES_HISTORY,
  PAY_MERCHANT_OPS_PAYOUTS_LIST,
  PAY_MERCHANT_OPS_WEBHOOKS_LIST,
  PAY_MERCHANT_OPS_WEBHOOKS_DELIVERIES_LIST,
  PAY_MERCHANT_OPS_DISPUTES_UPLOAD_EVIDENCE,
  PAY_MERCHANT_OPS_TEAM_INVITE,
  PAY_MERCHANT_OPS_TEAM_CHANGE_ROLE,
  PAY_MERCHANT_OPS_TEAM_REMOVE,
  PAY_MERCHANT_OPS_NOTIFICATIONS_MARK_READ,
  PAY_MERCHANT_OPS_NOTIFICATIONS_MARK_ALL_READ,
  PAY_MERCHANT_OPS_DISPUTES_SUMMARY,
  PAY_MERCHANT_OPS_DISPUTES_GET,
  PAY_MERCHANT_OPS_DISPUTES_ADD_EVIDENCE,
  PAY_MERCHANT_OPS_DISPUTES_RESPOND,
  PAY_MERCHANT_OPS_CUSTOMERS_LIST,
  PAY_MERCHANT_OPS_CUSTOMERS_GET,
  PAY_MERCHANT_OPS_DISPUTES_FUNDS,
  PAY_MERCHANT_OPS_EXPORTS_EXPIRE,
  PAY_MERCHANT_OPS_INVOICES_LIST,
  PAY_MERCHANT_OPS_INVOICES_GET,
  PAY_MERCHANT_OPS_INVOICES_CREATE,
  PAY_MERCHANT_OPS_INVOICES_SEND,
  PAY_MERCHANT_OPS_INVOICES_REISSUE_LINK,
  PAY_MERCHANT_OPS_INVOICES_VOID,
  PAY_MERCHANT_OPS_INVOICES_MARK_PAID_BY_PAYMENT,
  PAY_MERCHANT_OPS_PERMISSIONS_CATALOGUE,
  PAY_MERCHANT_OPS_WEBHOOKS_CREATE,
  PAY_MERCHANT_OPS_WEBHOOKS_UPDATE,
  PAY_MERCHANT_OPS_WEBHOOKS_DISABLE,
  PAY_MERCHANT_OPS_WEBHOOKS_ENABLE,
  PAY_MERCHANT_OPS_WEBHOOKS_ROTATE_SECRET,
  PAY_MERCHANT_OPS_WEBHOOKS_DELIVERIES_RETRY,
  PAY_MERCHANT_OPS_WEBHOOKS_DELIVERIES_RECOVER,
  PAY_MERCHANT_OPS_DISPUTES_LIST,
  PAY_MERCHANT_OPS_WEBHOOKS_CATALOGUE,
} from '@intafaced/contracts/pay-merchant-ops-procedures';

export interface MerchantOpsDeps {
  readonly sql?: Sql;
  readonly founderAuthority: FounderAuthority;
  readonly disputes?: DisputeCaseStore;
  readonly evidence?: DisputeEvidenceGate;
  readonly invoiceLinks?: InvoiceLinkPort;
  readonly exports?: ExportDeps;
  readonly ledger?: ExportDeps['ledger'];
  /** http://localhost webhook URLs. Production leaves this off. */
  readonly webhooksAllowLocalHttp?: boolean;
  readonly webhookRetry?: WebhookRetryLimit;
  readonly webhookSettings?: WebhookSettings;
  readonly webhookResolver?: WebhookResolver | undefined;
  readonly webhookSecretKey?: Buffer | null;
  readonly disputeFundsLedger?: DisputeFundsLedger;
  readonly teamEmailInvite?: TeamEmailInviteLimit;
  readonly exportKick?: (jobId: string, run: () => Promise<boolean>) => void;
  readonly receiptPlaces?: ReceiptAssetPlaces;
}

function makeParts(deps: MerchantOpsDeps) {
  const sql = deps.sql;
  const parts = sql
    ? {
        sql,
        team: new TeamService(sql, deps.teamEmailInvite),
        security: new MerchantSecurity(sql),
        disputeStore: deps.disputes ?? defaultDisputeCaseStore,
        disputes: new DisputeOpsService(sql, deps.disputes ?? defaultDisputeCaseStore, deps.evidence ?? EVIDENCE_UPLOAD_OFF),
        invoices: new InvoiceService(sql, deps.invoiceLinks),
        customers: new CustomerDirectory(sql),
        kyb: new MerchantKybView(sql),
        activation: new MerchantActivationView(sql),
        exports: new ExportService(sql, {
          ...deps.exports,
          disputes: deps.exports?.disputes ?? deps.disputes ?? defaultDisputeCaseStore,
          ledger: deps.exports?.ledger ?? deps.ledger,
        }),
        notifications: new NotificationService(sql),
        branding: new ReceiptBrandingService(sql, deps.receiptPlaces ?? null),
        activity: new ActivityFeed(sql),
        payouts: new PayoutList(sql),
        webhooks: new WebhookOps(sql, {
          allowLocalHttp: deps.webhooksAllowLocalHttp === true,
          retry: deps.webhookRetry,
          ...(deps.webhookSettings ? { settings: deps.webhookSettings } : {}),
          ...(deps.webhookResolver ? { resolver: deps.webhookResolver } : {}),
          secretKey: deps.webhookSecretKey ?? null,
        }),
        notes: new OperatorNotes(sql),
      }
    : null;
  const need = () => {
    if (!parts) throw new MerchantOpsError('pay.merchant_ops_unavailable', 'unavailable');
    return parts;
  };
  return { need };
}

const inlineSchema1 = z.object({ disputeId: z.string().trim().min(1).max(200) });
const inlineSchema2 = z.object({ reason: z.enum(DISPUTE_REASON_CATEGORIES) });
const inlineSchema3 = z.object({ requestId: id, invoiceId: id });
const inlineSchema4 = z.object({}).strict();
const inlineSchema5 = z.object({ requireMfa: z.boolean(), expectedRevision: z.number().int().min(0) }).strict();
const inlineSchema6 = z.object({}).strict();
const inlineSchema7 = z.object({ role: z.string().trim().min(1).max(32) }).passthrough();
const inlineSchema8 = z.object({}).strict();
const inlineSchema9 = z.object({}).strict();
const inlineSchema10 = z.object({ jobId: id });
const inlineSchema11 = z.object({}).strict();
const inlineSchema12 = z.object({ amount: z.string(), assetId: z.string() }).strict();
const inlineSchema13 = z.object({}).strict();
const inlineSchema14 = z
  .object({
    succeeded: z.boolean().optional(),
    failed: z.boolean().optional(),
    refunded: z.boolean().optional(),
  })
  .strict();
const inlineSchema15 = z.object({ kind: z.enum(STATUS_EMAIL_KINDS) }).strict();

export function createMerchantOpsRouter(deps: MerchantOpsDeps) {
  const read = ownMerchantRead();
  const { need } = makeParts(deps);
  const teamMember = teamMemberCheck(() => need().sql);
  const memberWrite = anyScopeProcedure(PAY_OR_ONBOARD, { module: 'pay', check: teamMember });
  const exit = signedInProcedure({ check: membershipExit });
  const kick =
    deps.exportKick ??
    ((_jobId: string, run: () => Promise<boolean>) => {
      setImmediate(() => void run().catch(() => undefined));
    });

  const callerOf = (ctx: { principal: { userId: string; kid?: string | undefined; mfa?: boolean; sub_account?: string | undefined } }) =>
    resolveMerchantCaller(need().sql, ctx.principal);
  return router({
    merchantOps: router({
      disputes: router({
        list: mountRecord(
          PAY_MERCHANT_OPS_DISPUTES_LIST,
          ({ ctx, input }) => wrapOps(async () => need().disputes.list(await callerOf(ctx), input)),
          payRefusal,
        ),
        summary: mountRecord(
          PAY_MERCHANT_OPS_DISPUTES_SUMMARY,
          ({ ctx }) => wrapOps(async () => need().disputes.summary(await callerOf(ctx))),
          payRefusal,
        ),
        reviewDraft: read
          .input(inlineSchema1)
          .query(({ ctx, input }) =>
            wrapOps(async () =>
              new DisputeEvidenceDraft(need().sql, need().disputeStore).reviewDraft(await callerOf(ctx), input.disputeId),
            ),
          ),
        guidance: read.input(inlineSchema2).query(({ ctx, input }) =>
          wrapOps(async () => {
            await callerOf(ctx);
            return disputeGuidance(input.reason);
          }),
        ),
        funds: mountRecord(
          PAY_MERCHANT_OPS_DISPUTES_FUNDS,
          ({ ctx, input }) =>
            wrapOps(async () => readDisputeFunds(await callerOf(ctx), need().disputeStore, deps.disputeFundsLedger, input.disputeId)),
          payRefusal,
        ),
        get: mountRecord(
          PAY_MERCHANT_OPS_DISPUTES_GET,
          ({ ctx, input }) => wrapOps(async () => need().disputes.get(await callerOf(ctx), input.disputeId)),
          payRefusal,
        ),
        addEvidence: mountRecord(
          PAY_MERCHANT_OPS_DISPUTES_ADD_EVIDENCE,
          ({ ctx, input }) => wrapOps(async () => need().disputes.addEvidence(await callerOf(ctx), input)),
          { refusalOf: payRefusal, checks: { teamMember } },
        ),
        uploadEvidence: mountRecord(
          PAY_MERCHANT_OPS_DISPUTES_UPLOAD_EVIDENCE,
          ({ ctx, input }) => wrapOps(async () => need().disputes.uploadEvidence(await callerOf(ctx), input)),
          { refusalOf: payRefusal, checks: { teamMember } },
        ),
        getEvidence: mountRecord(
          PAY_MERCHANT_OPS_DISPUTES_GET_EVIDENCE,
          ({ ctx, input }) => wrapOps(async () => need().disputes.getEvidence(await callerOf(ctx), input.evidenceId)),
          payRefusal,
        ),
        respond: mountRecord(
          PAY_MERCHANT_OPS_DISPUTES_RESPOND,
          ({ ctx, input }) => wrapOps(async () => need().disputes.respond(await callerOf(ctx), input)),
          { refusalOf: payRefusal, checks: { teamMember } },
        ),
      }),

      invoices: router({
        create: mountRecord(
          PAY_MERCHANT_OPS_INVOICES_CREATE,
          ({ ctx, input }) => wrapOps(async () => need().invoices.create(await callerOf(ctx), input)),
          { refusalOf: payRefusal, checks: { teamMember } },
        ),
        list: mountRecord(
          PAY_MERCHANT_OPS_INVOICES_LIST,
          ({ ctx, input }) => wrapOps(async () => need().invoices.list(await callerOf(ctx), input)),
          payRefusal,
        ),
        get: mountRecord(
          PAY_MERCHANT_OPS_INVOICES_GET,
          ({ ctx, input }) => wrapOps(async () => need().invoices.get(await callerOf(ctx), input.invoiceId)),
          payRefusal,
        ),
        send: mountRecord(
          PAY_MERCHANT_OPS_INVOICES_SEND,
          ({ ctx, input }) => wrapOps(async () => need().invoices.send(await callerOf(ctx), input)),
          { refusalOf: payRefusal, checks: { teamMember } },
        ),
        duplicate: memberWrite
          .input(inlineSchema3)
          .mutation(({ ctx, input }) => wrapOps(async () => need().invoices.duplicate(await callerOf(ctx), input))),
        void: mountRecord(
          PAY_MERCHANT_OPS_INVOICES_VOID,
          ({ ctx, input }) => wrapOps(async () => need().invoices.void(await callerOf(ctx), input)),
          { refusalOf: payRefusal, checks: { teamMember } },
        ),
        reissueLink: mountRecord(
          PAY_MERCHANT_OPS_INVOICES_REISSUE_LINK,
          ({ ctx, input }) => wrapOps(async () => need().invoices.reissueLink(await callerOf(ctx), input)),
          { refusalOf: payRefusal, checks: { teamMember } },
        ),
        markPaidByPayment: mountRecord(
          PAY_MERCHANT_OPS_INVOICES_MARK_PAID_BY_PAYMENT,
          ({ ctx, input }) => wrapOps(async () => need().invoices.markPaidByPayment(await callerOf(ctx), input)),
          { refusalOf: payRefusal, checks: { teamMember } },
        ),
      }),

      customers: router({
        list: mountRecord(
          PAY_MERCHANT_OPS_CUSTOMERS_LIST,
          ({ ctx, input }) => wrapOps(async () => need().customers.list(await callerOf(ctx), input)),
          payRefusal,
        ),
        summary: mountRecord(
          PAY_MERCHANT_OPS_CUSTOMERS_SUMMARY,
          ({ ctx, input }) => wrapOps(async () => need().customers.summary(await callerOf(ctx), input)),
          payRefusal,
        ),
        get: mountRecord(
          PAY_MERCHANT_OPS_CUSTOMERS_GET,
          ({ ctx, input }) => wrapOps(async () => need().customers.get(await callerOf(ctx), input)),
          payRefusal,
        ),
        series: mountRecord(
          PAY_MERCHANT_OPS_CUSTOMERS_SERIES,
          ({ ctx, input }) => wrapOps(async () => need().customers.series(await callerOf(ctx), input)),
          payRefusal,
        ),
      }),

      security: router({
        get: read.input(inlineSchema4).query(({ ctx }) => wrapOps(async () => need().security.get(await callerOf(ctx)))),
        setRequireMfa: memberWrite
          .input(inlineSchema5)
          .mutation(({ ctx, input }) => wrapOps(async () => need().security.setRequireMfa(await callerOf(ctx), input))),
      }),

      team: router({
        list: mountRecord(
          PAY_MERCHANT_OPS_TEAM_LIST,
          ({ ctx, input }) => wrapOps(async () => need().team.list(await callerOf(ctx), input)),
          payRefusal,
        ),
        history: mountRecord(
          PAY_MERCHANT_OPS_TEAM_HISTORY,
          ({ ctx, input }) => wrapOps(async () => need().team.history(await callerOf(ctx), input)),
          payRefusal,
        ),
        me: mountRecord(
          PAY_MERCHANT_OPS_TEAM_ME,
          ({ ctx }) =>
            wrapOps(async () => {
              const c = await callerOf(ctx);
              return { merchantId: c.merchantId, userId: c.userId, role: c.role };
            }),
          payRefusal,
        ),
        invite: mountRecord(
          PAY_MERCHANT_OPS_TEAM_INVITE,
          ({ ctx, input }) => wrapOps(async () => need().team.invite(await callerOf(ctx), input)),
          { refusalOf: payRefusal, checks: { teamMember } },
        ),
        changeRole: mountRecord(
          PAY_MERCHANT_OPS_TEAM_CHANGE_ROLE,
          ({ ctx, input }) => wrapOps(async () => need().team.changeRole(await callerOf(ctx), input)),
          { refusalOf: payRefusal, checks: { teamMember } },
        ),
        remove: mountRecord(
          PAY_MERCHANT_OPS_TEAM_REMOVE,
          ({ ctx, input }) => wrapOps(async () => need().team.remove(await callerOf(ctx), input)),
          { refusalOf: payRefusal, checks: { teamMember } },
        ),
        leave: exit.input(inlineSchema6).mutation(({ ctx }) => wrapOps(async () => need().team.leave(await callerOf(ctx)))),
        myInvitations: mountRecord(
          PAY_MERCHANT_OPS_TEAM_MY_INVITATIONS,
          ({ ctx }) => wrapOps(async () => need().team.myInvitations(ctx.principal.userId)),
          payRefusal,
        ),
        acceptInvite: mountRecord(
          PAY_MERCHANT_OPS_TEAM_ACCEPT_INVITE,
          ({ ctx, input }) =>
            wrapOps(async () => {
              if (!isInteractivePrincipal(ctx.principal)) throw new MerchantOpsError('pay.team_interactive_only', 'forbidden');
              return need().team.acceptInvite(ctx.principal.userId, input.memberId);
            }),
          payRefusal,
        ),
        declineInvite: mountRecord(
          PAY_MERCHANT_OPS_TEAM_DECLINE_INVITE,
          ({ ctx, input }) =>
            wrapOps(async () => {
              if (!isInteractivePrincipal(ctx.principal)) throw new MerchantOpsError('pay.team_interactive_only', 'forbidden');
              return need().team.declineInvite(ctx.principal.userId, input.memberId);
            }),
          { refusalOf: payRefusal, checks: { membershipExit } },
        ),
      }),

      permissions: router({
        catalogue: mountRecord(
          PAY_MERCHANT_OPS_PERMISSIONS_CATALOGUE,
          ({ ctx }) =>
            wrapOps(async () => {
              await callerOf(ctx);
              return permissionCatalogue();
            }),
          payRefusal,
        ),
        updateRole: read.input(inlineSchema7).mutation(({ ctx }) =>
          wrapOps(async () => {
            await callerOf(ctx);
            return refuseBuiltInRoleEdit();
          }),
        ),
      }),

      risk: router({
        policy: read.input(inlineSchema8).query(({ ctx }) =>
          wrapOps(async () => {
            await callerOf(ctx);
            return merchantRiskPolicy();
          }),
        ),
      }),

      kyb: router({
        current: mountRecord(
          PAY_MERCHANT_OPS_KYB_CURRENT,
          ({ ctx }) => wrapOps(async () => need().kyb.current(await callerOf(ctx))),
          payRefusal,
        ),
        history: mountRecord(
          PAY_MERCHANT_OPS_KYB_HISTORY,
          ({ ctx, input }) => wrapOps(async () => need().kyb.history(await callerOf(ctx), input)),
          payRefusal,
        ),
      }),

      activation: router({
        get: mountRecord(
          PAY_MERCHANT_OPS_ACTIVATION_GET,
          ({ ctx }) => wrapOps(async () => need().activation.get(await callerOf(ctx))),
          payRefusal,
        ),
      }),

      exports: router({
        create: mountRecord(
          PAY_MERCHANT_OPS_EXPORTS_CREATE,
          ({ ctx, input }) =>
            wrapOps(async () => {
              const p = need();
              const caller = await callerOf(ctx);
              const { period, ...rest } = input;
              const filters = period ? zonedFilters(rest.filters, period, new Date()) : rest.filters;
              const result = await p.exports.create(caller, { ...rest, filters });
              if (result.created) kick(result.job.jobId, () => p.exports.process(result.job.jobId));
              return result.job;
            }),
          { refusalOf: payRefusal, checks: { teamMember } },
        ),
        options: read.input(inlineSchema9).query(({ ctx }) => wrapOps(async () => reportOptions(await callerOf(ctx)))),
        list: mountRecord(
          PAY_MERCHANT_OPS_EXPORTS_LIST,
          ({ ctx, input }) => wrapOps(async () => need().exports.list(await callerOf(ctx), input)),
          payRefusal,
        ),
        expire: mountRecord(
          PAY_MERCHANT_OPS_EXPORTS_EXPIRE,
          ({ ctx, input }) => wrapOps(async () => need().exports.expire(await callerOf(ctx), input.jobId)),
          { refusalOf: payRefusal, checks: { teamMember } },
        ),
        get: read
          .input(inlineSchema10)
          .query(({ ctx, input }) => wrapOps(async () => need().exports.get(await callerOf(ctx), input.jobId))),
        download: mountRecord(
          PAY_MERCHANT_OPS_EXPORTS_DOWNLOAD,
          ({ ctx, input }) => wrapOps(async () => need().exports.download(await callerOf(ctx), input.jobId)),
          payRefusal,
        ),
      }),

      activity: router({
        list: mountRecord(
          PAY_MERCHANT_OPS_ACTIVITY_LIST,
          ({ ctx, input }) => wrapOps(async () => need().activity.list(await callerOf(ctx), input)),
          payRefusal,
        ),
      }),

      payouts: router({
        list: mountRecord(
          PAY_MERCHANT_OPS_PAYOUTS_LIST,
          ({ ctx, input }) => wrapOps(async () => need().payouts.list(await callerOf(ctx), input)),
          payRefusal,
        ),
      }),

      webhooks: router({
        list: mountRecord(
          PAY_MERCHANT_OPS_WEBHOOKS_LIST,
          ({ ctx, input }) => wrapOps(async () => need().webhooks.list(await callerOf(ctx), input)),
          payRefusal,
        ),
        create: mountRecord(
          PAY_MERCHANT_OPS_WEBHOOKS_CREATE,
          ({ ctx, input }) => wrapOps(async () => need().webhooks.create(await callerOf(ctx), input)),
          { refusalOf: payRefusal, checks: { teamMember } },
        ),
        update: mountRecord(
          PAY_MERCHANT_OPS_WEBHOOKS_UPDATE,
          ({ ctx, input }) => wrapOps(async () => need().webhooks.update(await callerOf(ctx), input)),
          { refusalOf: payRefusal, checks: { teamMember } },
        ),
        disable: mountRecord(
          PAY_MERCHANT_OPS_WEBHOOKS_DISABLE,
          ({ ctx, input }) => wrapOps(async () => need().webhooks.disable(await callerOf(ctx), input.endpointId)),
          { refusalOf: payRefusal, checks: { teamMember } },
        ),
        enable: mountRecord(
          PAY_MERCHANT_OPS_WEBHOOKS_ENABLE,
          ({ ctx, input }) => wrapOps(async () => need().webhooks.enable(await callerOf(ctx), input.endpointId)),
          { refusalOf: payRefusal, checks: { teamMember } },
        ),
        rotateSecret: mountRecord(
          PAY_MERCHANT_OPS_WEBHOOKS_ROTATE_SECRET,
          ({ ctx, input }) => wrapOps(async () => need().webhooks.rotateSecret(await callerOf(ctx), input)),
          { refusalOf: payRefusal, checks: { teamMember } },
        ),
        deliveries: router({
          list: mountRecord(
            PAY_MERCHANT_OPS_WEBHOOKS_DELIVERIES_LIST,
            ({ ctx, input }) => wrapOps(async () => need().webhooks.listDeliveries(await callerOf(ctx), input)),
            payRefusal,
          ),
          retry: mountRecord(
            PAY_MERCHANT_OPS_WEBHOOKS_DELIVERIES_RETRY,
            ({ ctx, input }) => wrapOps(async () => need().webhooks.retry(await callerOf(ctx), input)),
            { refusalOf: payRefusal, checks: { teamMember } },
          ),
          attempts: mountRecord(
            PAY_MERCHANT_OPS_WEBHOOKS_DELIVERIES_ATTEMPTS,
            ({ ctx, input }) => wrapOps(async () => need().webhooks.attempts(await callerOf(ctx), input)),
            payRefusal,
          ),
          recover: mountRecord(
            PAY_MERCHANT_OPS_WEBHOOKS_DELIVERIES_RECOVER,
            ({ ctx, input }) => wrapOps(async () => need().webhooks.recover(await callerOf(ctx), input)),
            { refusalOf: payRefusal, checks: { teamMember } },
          ),
        }),
        policy: mountRecord(
          PAY_MERCHANT_OPS_WEBHOOKS_POLICY,
          ({ ctx }) => wrapOps(async () => need().webhooks.policy(await callerOf(ctx))),
          payRefusal,
        ),
        catalogue: mountRecord(
          PAY_MERCHANT_OPS_WEBHOOKS_CATALOGUE,
          ({ ctx }) => wrapOps(async () => need().webhooks.catalogue(await callerOf(ctx))),
          payRefusal,
        ),
        guide: mountRecord(
          PAY_MERCHANT_OPS_WEBHOOKS_GUIDE,
          ({ ctx }) => wrapOps(async () => need().webhooks.guide(await callerOf(ctx))),
          payRefusal,
        ),
        health: mountRecord(
          PAY_MERCHANT_OPS_WEBHOOKS_HEALTH,
          ({ ctx }) => wrapOps(async () => need().webhooks.health(await callerOf(ctx))),
          payRefusal,
        ),
      }),

      notifications: router({
        list: mountRecord(
          PAY_MERCHANT_OPS_NOTIFICATIONS_LIST,
          ({ ctx, input }) => wrapOps(async () => need().notifications.list(await callerOf(ctx), input)),
          payRefusal,
        ),
        unreadCount: mountRecord(
          PAY_MERCHANT_OPS_NOTIFICATIONS_UNREAD_COUNT,
          ({ ctx }) => wrapOps(async () => need().notifications.unreadCount(await callerOf(ctx))),
          payRefusal,
        ),
        markRead: mountRecord(
          PAY_MERCHANT_OPS_NOTIFICATIONS_MARK_READ,
          ({ ctx, input }) => wrapOps(async () => need().notifications.markRead(await callerOf(ctx), input.notificationIds)),
          { refusalOf: payRefusal, checks: { teamMember } },
        ),
        markAllRead: mountRecord(
          PAY_MERCHANT_OPS_NOTIFICATIONS_MARK_ALL_READ,
          ({ ctx }) => wrapOps(async () => need().notifications.markAllRead(await callerOf(ctx))),
          { refusalOf: payRefusal, checks: { teamMember } },
        ),
        preferences: router({
          list: mountRecord(
            PAY_MERCHANT_OPS_NOTIFICATIONS_PREFERENCES_LIST,
            ({ ctx }) => wrapOps(async () => need().notifications.preferences(await callerOf(ctx))),
            payRefusal,
          ),
          history: mountRecord(
            PAY_MERCHANT_OPS_NOTIFICATIONS_PREFERENCES_HISTORY,
            ({ ctx, input }) => wrapOps(async () => need().notifications.preferenceHistory(await callerOf(ctx), input)),
            payRefusal,
          ),
          set: mountRecord(
            PAY_MERCHANT_OPS_NOTIFICATIONS_PREFERENCES_SET,
            ({ ctx, input }) => wrapOps(async () => need().notifications.setPreference(await callerOf(ctx), input)),
            payRefusal,
          ),
        }),
      }),

      receiptBranding: router({
        get: read.input(inlineSchema11).query(({ ctx }) => wrapBranding(async () => need().branding.getForMerchant(await callerOf(ctx)))),
        save: memberWrite
          .input(templateInput)
          .mutation(({ ctx, input }) => wrapBranding(async () => need().branding.saveForMerchant(await callerOf(ctx), input))),
        preview: read
          .input(inlineSchema12)
          .query(({ ctx, input }) => wrapBranding(async () => need().branding.preview(await callerOf(ctx), input))),
      }),
      statusEmails: router({
        get: read.input(inlineSchema13).query(({ ctx }) => wrapBranding(async () => need().branding.statusGet(await callerOf(ctx)))),
        set: memberWrite
          .input(inlineSchema14)
          .mutation(({ ctx, input }) => wrapBranding(async () => need().branding.statusSet(await callerOf(ctx), input))),
        sendTest: memberWrite
          .input(inlineSchema15)
          .mutation(({ ctx, input }) => wrapBranding(async () => need().branding.sendTest(await callerOf(ctx), input.kind))),
      }),
    }),
  });
}

/**
 * External: The subtree mounted at `founderAdmin.ops` (see namespaces/founder-admin.ts).
 * tRPC cannot merge two routers that both define `founderAdmin`, so the notes
 * are handed to the founder-admin router to mount, not merged beside it.
 */
const inlineSchema16 = z.object({}).strict();

export function createFounderOpsRouter(deps: MerchantOpsDeps) {
  const founder = founderProcedure(deps.founderAuthority);
  const { need } = makeParts(deps);
  const founderIdOf = (ctx: unknown): string => {
    const value = (ctx as { founderUserId?: unknown }).founderUserId;
    if (typeof value !== 'string' || value.length === 0) throw new MerchantOpsError('pay.founder_authority_missing', 'forbidden');
    return value;
  };

  return router({
    notes: router({
      add: mountRecord(
        PAY_FOUNDER_ADMIN_OPS_NOTES_ADD,
        ({ ctx, input }) => wrapOps(async () => need().notes.add(founderIdOf(ctx), input)),
        { refusalOf: payRefusal, founder },
      ),
      list: mountRecord(PAY_FOUNDER_ADMIN_OPS_NOTES_LIST, ({ input }) => wrapOps(async () => need().notes.list(input)), {
        refusalOf: payRefusal,
        founder,
      }),
      retract: mountRecord(
        PAY_FOUNDER_ADMIN_OPS_NOTES_RETRACT,
        ({ ctx, input }) => wrapOps(async () => need().notes.retract(founderIdOf(ctx), input)),
        { refusalOf: payRefusal, founder },
      ),
    }),
    receiptTemplate: router({
      get: founder.input(inlineSchema16).query(() => wrapBranding(async () => need().branding.getOpsDefault())),
      save: founder
        .input(templateInput)
        .mutation(({ ctx, input }) => wrapBranding(async () => need().branding.saveOpsDefault(founderIdOf(ctx), input))),
    }),
  });
}

const templateInput = z
  .object({
    requestId: id,
    logoRef: z.string().nullable(),
    accent: z.string().nullable(),
    footer: z.string(),
    language: z.string(),
  })
  .strict();

async function wrapBranding<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await wrapOps(fn);
  } catch (error) {
    if (error instanceof StatusEmailNotConnected) {
      throw new TRPCError({ code: 'PRECONDITION_FAILED', message: 'vendor.email', cause: error });
    }
    if (error instanceof ReceiptPrecisionUnset || error instanceof ReceiptPrecisionInvalid) {
      throw new TRPCError({ code: 'PRECONDITION_FAILED', message: error.code, cause: error });
    }
    throw error;
  }
}
export type FounderOpsRouter = ReturnType<typeof createFounderOpsRouter>;
