import { createDualControl, DualControlError, MISSING_OPERATOR } from '@intafaced/contracts/action-approval-client';

export { MISSING_OPERATOR, DualControlError };

export const { dualControlRefuse, requireDualControl } = createDualControl({ subject: 'the token service' });
