/**
 * The one place a step-up is signed by this device. `stepUp.begin` says when the device's key must sign and
 * with which key; the client remembers that for the challenge, and `stepUp.complete` for the same challenge carries the
 * signature, whichever room asked. Every room that confirms a sensitive action goes through `api.call`, so none of them
 * signs by itself. Without the key in this browser the call goes unsigned and identity refuses it with its reason.
 */
import type { DeviceApproval } from '@intafaced/contracts/device-signature';
import { isRecord } from '@intafaced/contracts/guards';

type Pending = { readonly keyId: string; readonly scope: string; readonly payloadHash: string };

const pending = new Map<string, Pending>();
const MAX_PENDING = 32;

/** Remember what a begun step-up asks this device to sign. */
export function rememberStepUpBegin(data: unknown): void {
  if (!isRecord(data) || typeof data.challengeId !== 'string') return;
  const device = data.device;
  if (!isRecord(device) || device.required !== true || typeof device.keyId !== 'string') return;
  if (typeof data.scope !== 'string' || typeof data.payloadHash !== 'string') return;
  if (pending.size >= MAX_PENDING) pending.delete(pending.keys().next().value as string);
  pending.set(data.challengeId, { keyId: device.keyId, scope: data.scope, payloadHash: data.payloadHash });
}

/** The complete call's input, signed by this device when its begin asked for it. */
export async function signStepUpComplete<T>(
  input: T,
  sign?: (request: Pending & { challengeId: string }) => Promise<DeviceApproval | null>,
): Promise<T> {
  if (!isRecord(input) || typeof input.challengeId !== 'string' || input.deviceApproval !== undefined) return input;
  const asked = pending.get(input.challengeId);
  if (!asked) return input;
  const signer = sign ?? (async (request) => (await import('./device-signing-key')).deviceApprovalFor(request));
  let deviceApproval: DeviceApproval | null = null;
  try {
    deviceApproval = await signer({ ...asked, challengeId: input.challengeId });
  } catch {
    deviceApproval = null;
  }
  return deviceApproval ? { ...input, deviceApproval } : input;
}
