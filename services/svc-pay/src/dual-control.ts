import { createDualControl, DualControlError, MISSING_OPERATOR, readConfirmOperatorId } from '@intafaced/contracts/action-approval-client';

export { MISSING_OPERATOR, DualControlError, readConfirmOperatorId };

export const { dualControlRefuse, requireDualControl } = createDualControl({ subject: 'the pay service' });
