import { recipes, type AccountRef, type PostRequest } from '@intafaced/ledger-client';
import { isSandboxRailId } from './sandbox-key-routing.js';

export function isLiveLedgerAccount(account: AccountRef): boolean {
  if (account.ownerType === 'treasury' && account.ownerId.startsWith('rail:')) {
    return !isSandboxRailId(account.ownerId.slice('rail:'.length));
  }
  return true;
}

export function liveAccountsIn(request: PostRequest): AccountRef[] {
  return request.entries.filter((entry) => isLiveLedgerAccount(entry.account)).map((entry) => entry.account);
}

type ChargebackProbe = Parameters<typeof recipes.chargebackOpen>[0];

export function sandboxChargebackOpeningProbe(input: ChargebackProbe): PostRequest {
  return recipes.chargebackOpen(input);
}

export function sandboxChargebackWonProbe(input: ChargebackProbe): PostRequest {
  return recipes.chargebackWon(input);
}
