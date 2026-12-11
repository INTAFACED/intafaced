import { WITHDRAW_TOKEN_APPROVAL, type DeviceApproval, type WithdrawTokenApproval } from '@intafaced/contracts/device-signature';
import { IDENTITY_DEVICE_KEY_CHALLENGE } from '@intafaced/contracts/identity-device-key-procedures';
import { isRecord } from '@intafaced/contracts/guards';
import type { ApiClient } from './api';

type Pending = { readonly keyId: string; readonly scope: string; readonly payloadHash: string };

const pending = new Map<string, Pending>();
const MAX_PENDING = 32;

export function rememberStepUpBegin(data: unknown): void {
  if (!isRecord(data) || typeof data.challengeId !== 'string') return;
  const device = data.device;
  if (!isRecord(device) || device.required !== true || typeof device.keyId !== 'string') return;
  if (typeof data.scope !== 'string' || typeof data.payloadHash !== 'string') return;
  if (pending.size >= MAX_PENDING) pending.delete(pending.keys().next().value as string);
  pending.set(data.challengeId, { keyId: device.keyId, scope: data.scope, payloadHash: data.payloadHash });
}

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

export async function signWithdrawToken(api: Pick<ApiClient, 'call'>, signal?: AbortSignal): Promise<WithdrawTokenApproval | null> {
  if (typeof indexedDB === 'undefined') return null;
  const { deviceApprovalFor, holdsDeviceKey } = await import('./device-signing-key');
  if (!(await holdsDeviceKey())) return null;
  const asked = await api.call(IDENTITY_DEVICE_KEY_CHALLENGE, {}, { signal });
  if (!asked.ok || !asked.data.required) return null;
  const { keyId, challengeId } = asked.data;
  const approval = await deviceApprovalFor({ keyId, challengeId, ...WITHDRAW_TOKEN_APPROVAL });
  return approval ? { ...approval, challengeId } : null;
}
