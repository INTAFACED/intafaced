/**
 * What the customer app's `features/public/vip-application.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';

export const applicationSchema = z.object({
  id: z.string().min(1),
  requestId: z.string().min(1),
  status: z.enum(['pending', 'approved', 'approved_no_trial', 'rejected']),
  proof: z.object({ fileName: z.string().min(1), contentType: z.string().min(1), byteLength: z.number().int().min(1), sha256: z.string() }),
  note: z.string().nullable(),
  scheduleVersion: z.string().min(1),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});
export const vipApplicationsSchema = z.object({
  rules: z.object({ proofTypes: z.array(z.string().min(1)).min(1), maxBytes: z.number().int().min(1) }).nullable(),
  /** Why applications are not open, when they are not: the owner's rules or the proof key unset. */
  closed: z.enum(['vip.application_unset', 'vip.proof_key_unset']).nullable(),
  applications: z.array(applicationSchema),
});
export const vipApplicationReplySchema = z.object({ application: applicationSchema });
