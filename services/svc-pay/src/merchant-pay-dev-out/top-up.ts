import { ControlError } from '../control/errors.js';

export function refuseTopUpUnwired(): never {
  throw new ControlError('pay.topup_unconfigured');
}
