/**
 * Our till app for Android (`apps/mobile/tap/till`), whose window has no passkeys. There nothing offers one, and whatever needs one says where it works.
 * Once its window has them, this is false by itself.
 */
export const isAppWithoutPasskeys = (): boolean =>
  typeof window !== 'undefined' && 'intafacedTill' in window && !window.PublicKeyCredential;
/** What a wallet that opens with a passkey says there, whatever it was asked to sign or send. */
export const CONFIRM_IN_BROWSER =
  'This app can’t use passkeys. Open INTAFACED in your browser to confirm this. Nothing was signed or sent.';
