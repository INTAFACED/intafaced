import { createDualControl, DualControlError, readConfirmOperatorId } from '@intafaced/contracts/action-approval-client';

export { DualControlError, readConfirmOperatorId };

export const { requireDualControl } = createDualControl({ subject: 'the edge', trimConfirm: false });
