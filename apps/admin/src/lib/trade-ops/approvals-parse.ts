import { actionApprovalSchema, type ActionApproval } from '@intafaced/contracts';

export function parseApproval(raw: unknown): ActionApproval | null {
  const r = actionApprovalSchema.safeParse(raw);
  return r.success ? r.data : null;
}
