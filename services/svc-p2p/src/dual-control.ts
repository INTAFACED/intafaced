import { createDualControl, DualControlError } from '@intafaced/contracts/action-approval-client';

export { DualControlError };

export const { requireDualControl } = createDualControl({ subject: 'the p2p merchant door', caseInsensitive: true });
