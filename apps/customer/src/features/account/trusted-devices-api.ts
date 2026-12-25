import type { StepUpBegin } from './security-step-up';

export function removeStepUp(deviceId: string, clientRequestId: string): StepUpBegin {
  return {
    scope: 'identity.step_up.trusted_device_remove',
    purpose: 'account.trustedDevice.remove',
    target: deviceId,
    fields: { deviceId, clientRequestId },
  };
}

export function approveStepUp(flowId: string): StepUpBegin {
  return { scope: 'identity.step_up.trusted_device_approve', purpose: 'account.trustedDevice.approve', target: flowId, fields: { flowId } };
}
