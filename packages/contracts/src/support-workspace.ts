import { z } from 'zod';

export const SUPPORT_WORKSPACE_ERROR_CODES = [
  'support.stale_ticket',
  'support.claim.queue_empty',
  'support.release.not_assignee',
  'support.not_lead',
  'support.not_staff',
] as const;
export type SupportWorkspaceErrorCode = (typeof SUPPORT_WORKSPACE_ERROR_CODES)[number];
export const supportWorkspaceErrorCodeSchema = z.enum(SUPPORT_WORKSPACE_ERROR_CODES);

export const supportExpectedSequenceSchema = z.number().int().nonnegative();
