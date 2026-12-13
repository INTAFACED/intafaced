import { anyScopeProcedure } from '@intafaced/contracts/trpc';

export function ownMerchantRead() {
  return anyScopeProcedure(['pay:onboard', 'pay:read'], { module: 'pay' });
}
