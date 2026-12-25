/** What this feature offers that draws nothing. `index.ts` also brings the old front's React parts; a front with its own look imports this. */
export { signWithBrowserWallet, walletChallengeSchema } from './browser-wallet';
export { sessionSchema, type Session } from './session-restore';
export {
  base64url,
  requestOwnerPasskey,
  requestPasskeyAssertion,
  signAssertion,
  signInWithPasskey,
  type PasskeyAssertion,
} from './webauthn';
