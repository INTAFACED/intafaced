/**
 * What this feature offers that draws nothing: the proofs our services ask for, and the calls that need more than one step. A front
 * with its own look imports this; `index.ts` also brings the old front's screens.
 */

export { stepUpBeginInput } from './authenticator-api';

export { byFamily, deviceName } from './devices-api';

export { cleanName, renameStepUp } from './passkey-names';

export { confirmWithStepUp, type StepUpBegin } from './security-step-up';
export { nativeRegistration, registrationFor, registrationPayload } from './security-webauthn';
export { liftRequestId } from './self-freeze';

export { approveStepUp, removeStepUp } from './trusted-devices-api';
