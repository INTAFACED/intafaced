/** What somebody can change of their account here. Asked by every page, so it comes before the code that does it. */
import type { PersonOrder } from '../../plug/person';

type What = PersonOrder['do'];
/** Whoever acts for a person gets no more than these; the others are absent, and nothing offers them. */
export const CAN: ReadonlySet<What> = new Set<What>([
  'change handle',
  'be findable',
  'prove email',
  'change password',
  'renew password',
  'add passkey',
  'rename passkey',
  'ask for my passkey',
  'add authenticator',
  'replace authenticator',
  'new recovery codes',
  'remove way in',
  'set idle sign-out',
  'ask to unlock',
  'stop the reset',
  'sign out',
  'sign out device',
  'forget device',
  'sign out the others',
  'that was me',
  'let in',
  'freeze',
  'ask to unfreeze',
  'unfreeze',
  'someone got in',
  'looked over',
  'tell of stolen money',
  'close account',
  'keep account',
  'make key',
  'make my link',
  'end key',
  'end all keys',
  'tell me by',
  'tell me about',
]);

export const WALLET: ReadonlySet<What> = new Set<What>([
  'make a wallet',
  'connect a wallet',
  'back up the wallet',
  'get back into the wallet',
]);

export const can = (what: What, signedIn: boolean): boolean =>
  what === 'set' || (signedIn && (CAN.has(what) || what === 'stop trading for me' || WALLET.has(what)));
