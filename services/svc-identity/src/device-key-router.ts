import { router, TRPCError } from '@intafaced/contracts/trpc';
import {
  IDENTITY_DEVICE_KEY_ADD,
  IDENTITY_DEVICE_KEY_CHALLENGE,
  IDENTITY_DEVICE_KEY_VIEW,
} from '@intafaced/contracts/identity-device-key-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { DeviceKeyError, type DeviceKeys } from './auth/device-keys.js';
import { SecurityStepUpError, toSecurityStepUpTrpc } from './auth/security-step-up.js';
import { codedRefusal } from './record-refusal.js';
import { toTrpcError } from './router.js';

/** A key that is not one is 400; a session off a trusted device 403; a device that already holds another key 409. */
function mapError(err: unknown): never {
  if (err instanceof DeviceKeyError) {
    const code =
      err.code === 'identity.device_key_invalid'
        ? 'BAD_REQUEST'
        : err.code === 'identity.device_not_trusted'
          ? 'FORBIDDEN'
          : err.code === 'identity.device_key_exists'
            ? 'CONFLICT'
            : 'PRECONDITION_FAILED';
    throw new TRPCError({ code, message: err.message, cause: err });
  }
  if (err instanceof SecurityStepUpError) return toSecurityStepUpTrpc(err);
  throw toTrpcError(err);
}

/**
 * Top-level `deviceKey`: the hybrid signing key of the trusted device this session is on. `view` reads it;
 * `add` adds one after a step-up. An API key and a sub-account are refused: they are not the person at a device.
 */
export function createDeviceKeyRouter(keys: DeviceKeys) {
  return router({
    deviceKey: router({
      view: mountRecord(
        IDENTITY_DEVICE_KEY_VIEW,
        async ({ ctx }) => {
          try {
            return await keys.view(ctx.principal);
          } catch (err) {
            return mapError(err);
          }
        },
        codedRefusal,
      ),
      challenge: mountRecord(
        IDENTITY_DEVICE_KEY_CHALLENGE,
        async ({ ctx }) => {
          try {
            return await keys.challenge(ctx.principal);
          } catch (err) {
            return mapError(err);
          }
        },
        codedRefusal,
      ),
      add: mountRecord(
        IDENTITY_DEVICE_KEY_ADD,
        async ({ ctx, input }) => {
          try {
            return await keys.add(ctx.principal, {
              publicKey: input.publicKey,
              proof: input.proof,
              clientRequestId: input.clientRequestId,
              stepUpApprovalId: input.stepUpApprovalId ?? null,
            });
          } catch (err) {
            return mapError(err);
          }
        },
        codedRefusal,
      ),
    }),
  });
}
