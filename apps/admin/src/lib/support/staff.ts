export const AVAILABILITIES = ['online', 'busy', 'offline'] as const;
export type Availability = (typeof AVAILABILITIES)[number];

export interface StaffMemberView {
  readonly userId: string;
  readonly role: 'agent' | 'lead';
  readonly appointedBy: string;
  readonly appointedAt: string;
  readonly availability: Availability;
  readonly availabilitySetAt: string | null;
  readonly lastHeartbeatAt: string | null;
}

export interface StaffPolicyView {
  readonly automaticOffline: 'set' | 'not_set';
  readonly heartbeatWindowSeconds: number | null;
}

export interface StaffDirectoryRow extends StaffMemberView {
  readonly groups: readonly { readonly id: string; readonly name: string }[];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const REASON_MAX = 500;

export interface StaffAvailabilityRequest {
  readonly action: 'staff_availability';
  readonly userId?: string;
  readonly availability: Availability;
  readonly reason?: string;
}

export function readStaffAvailabilityRequest(raw: Record<string, unknown>): StaffAvailabilityRequest | null {
  if (typeof raw.availability !== 'string' || !AVAILABILITIES.includes(raw.availability as Availability)) return null;
  if (raw.userId !== undefined && !(typeof raw.userId === 'string' && UUID.test(raw.userId))) return null;
  if (raw.reason !== undefined && !(typeof raw.reason === 'string' && raw.reason.trim() !== '' && raw.reason.length <= REASON_MAX))
    return null;
  return {
    action: 'staff_availability',
    availability: raw.availability as Availability,
    ...(raw.userId === undefined ? {} : { userId: raw.userId as string }),
    ...(raw.reason === undefined ? {} : { reason: (raw.reason as string).trim() }),
  };
}

export type StaffGate = { readonly ok: true } | { readonly ok: false; readonly why: string };

export function availabilityGate(
  me: StaffMemberView | null,
  target: StaffMemberView,
  next: Availability,
  reason: string,
  busy: boolean,
): StaffGate {
  if (busy) return { ok: false, why: 'A step is already in progress.' };
  if (!me) return { ok: false, why: 'You are not on the support staff list, so you cannot set availability.' };
  if (target.userId !== me.userId && me.role !== 'lead') return { ok: false, why: 'Only a lead can set someone else’s availability.' };
  if (target.availability === next) return { ok: false, why: `Already ${next}.` };
  if (reason.length > REASON_MAX) return { ok: false, why: `The reason can be at most ${REASON_MAX} characters.` };
  return { ok: true };
}

export function heartbeatNote(policy: StaffPolicyView): string {
  return policy.automaticOffline === 'set' && policy.heartbeatWindowSeconds !== null
    ? `Someone with no sign of life for ${policy.heartbeatWindowSeconds} seconds is shown offline by svc-support.`
    : 'Automatic offline is not set: the owner has not chosen a window, so nobody is moved to offline for being quiet. People set their own status.';
}
