import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSync } from 'oxc-parser';
import { describe, expect, it } from 'vitest';

const src = join(dirname(fileURLToPath(import.meta.url)), '..');

/** What opens an account, or tells its owner that somebody is changing that. */
const TABLES =
  'wallet_identities|social_identities|signin_phones|device_signing_keys|recovery_keys|recovery_plans|mfa_resets|trusted_devices|receive_contacts';
const COLUMNS =
  'password_hash|password_set|totp_secret|webauthn_creds|passkey_second_step|email_code_signin|recovery_code_hashes|email|email_verified_at';
const WRITES = [
  new RegExp(String.raw`\b(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+(?:${TABLES})\b`),
  new RegExp(String.raw`\bUPDATE\s+users\s+(?:AS\s+\w+\s+|\w+\s+)?SET\s(?:(?!\bWHERE\b)[\s\S])*?\b(?:${COLUMNS})\s*=`),
  /\bUPDATE\s+users\s+SET\s+\$\{/,
];
const GATE = ['assertFactorsMayChange', 'factorsMayChange', 'assertMayAddFactor', 'assertContactsMayChange'];

/** These ask the one gate in `factor-gate.ts`. */
const ASK = [
  'account/email-change.ts#confirm',
  'account/receive-contacts.ts#add',
  'account/receive-contacts.ts#remove',
  'account/receive-contacts.ts#verify',
  'auth/auth-service.ts#confirmTotpEnrolment',
  'auth/auth-service.ts#confirmWebauthnRegistration',
  'auth/auth-service.ts#removeWebauthnCredential',
  'auth/device-keys.ts#add',
  'auth/mfa-reset.ts#completeDueMfaReset',
  'auth/mfa-reset.ts#confirmMfaReset',
  'auth/mfa-reset.ts#startMfaReset',
  'auth/passkey-manage.ts#setPasskeyPurposes',
  'auth/passkey-manage.ts#setPasskeySecondStep',
  'auth/recovery-keys.ts#add',
  'auth/recovery-keys.ts#revoke',
  'auth/recovery-keys.ts#setPlan',
  'auth/signin-methods.ts#linkEmailCode',
  'auth/signin-methods.ts#linkPassword',
  'auth/signin-methods.ts#linkPhone',
  'auth/signin-methods.ts#linkWallet',
  'auth/signin-methods.ts#unlinkSigninMethod',
  'auth/totp-lifecycle.ts#disable',
  'auth/totp-lifecycle.ts#renewRecoveryCodes',
  'auth/totp-lifecycle.ts#replaceConfirm',
  'social/social-signin.ts#link',
  'social/social-signin.ts#unlink',
];

/** These don't, and why. A new line here is a decision about who can get into an account. */
const DONT: Readonly<Record<string, string>> = {
  'account/receive-contacts.ts#deliver': 'forgets a code that never left',
  'auth/auth-service.ts#changePassword':
    'asks the security lock itself. Its owner may set a new password with the old one while frozen; that alone never lifts the freeze',
  'auth/auth-service.ts#passFirstFactor': 'the same password, kept under a stronger hash',
  'auth/auth-service.ts#registerInvitedStaff': 'makes a new account',
  'auth/auth-service.ts#tryRedeemRecoveryCode': 'uses up a recovery code at sign-in',
  'auth/auth-service.ts#verifyAssertionAndAdvanceCounter': 'counts a use of a passkey',
  'auth/email-confirmation.ts#confirmEmail': 'proves the address the account already has',
  'auth/email-confirmation.ts#confirmEmailCode': 'proves the address the account already has',
  'auth/mfa-reset.ts#cancelMfaReset': 'stops a change',
  'auth/mfa-reset.ts#completeDueSupportReset':
    'asks the security lock itself, and a freeze from after the link was used. One from before is what its owner can only lift once they are in',
  'auth/mfa-reset.ts#waitToClearSecondSteps': 'begins a wait, for the link that asks before it',
  'auth/passkey-manage.ts#renamePasskey': 'a name only',
  'auth/password-reset.ts#completePasswordReset':
    'asks the security lock itself. After a freeze the owner needs a new password by mail before it can be lifted',
  'auth/sign-up.ts#accountWriter': 'makes a new account',
  'auth/support-recovery.ts#redeemSupportRecoveryLink':
    'asks the security lock itself. Two of the staff open it for an owner who froze the account and has no other way back',
  'auth/totp-lifecycle.ts#proveCurrent': 'uses up a recovery code',
  'auth/trusted-devices.ts#liveDevice': 'notes that a device was seen',
  'auth/trusted-devices.ts#removeDevice': 'takes a device away, which ends its sign-ins',
  'auth/trusted-devices.ts#trustDevice':
    'part of signing in. A freeze ends every sign-in, and its owner has to get in again, often on a new device, to lift it',
};

type Door = { name: string; asks: boolean };
type Node = { type: string; start: number; end: number; id?: Node | null; key?: Node; body?: unknown; value?: unknown; name?: string };

const isNode = (v: unknown): v is Node => typeof v === 'object' && v !== null && 'type' in v && typeof v.type === 'string';

function doorsOf(file: string): Door[] {
  const text = readFileSync(file, 'utf8');
  const bodies = new Map<string, { text: string; writes: boolean }>();
  const visit = (node: Node, within: string | null): void => {
    let name = within;
    const named = node.type === 'FunctionDeclaration' ? node.id : node.type === 'MethodDefinition' ? node.key : null;
    if (within === null && named?.name) {
      name = named.name;
      bodies.set(name, { text: text.slice(named.end, node.end), writes: bodies.get(name)?.writes ?? false });
    }
    if (node.type === 'TaggedTemplateExpression' && WRITES.some((write) => write.test(text.slice(node.start, node.end)))) {
      const at = name ?? '(top)';
      bodies.set(at, { text: bodies.get(at)?.text ?? '', writes: true });
    }
    for (const child of Object.values(node).flat()) if (isNode(child)) visit(child, name);
  };
  visit(parseSync(file, text).program, null);
  const calls = (body: string, name: string) => new RegExp(String.raw`\b${name}\(`).test(body);
  const asking = new Set(GATE);
  for (let grown = true; grown;) {
    grown = false;
    for (const [name, body] of bodies)
      if (!asking.has(name) && [...asking].some((gate) => calls(body.text, gate))) grown = Boolean(asking.add(name));
  }
  return [...bodies].filter(([, { writes }]) => writes).map(([name]) => ({ name, asks: asking.has(name) }));
}

const doors = readdirSync(src, { recursive: true, encoding: 'utf8' })
  .filter((f) => f.endsWith('.ts') && !/\.(?:test|testkit)\.ts$/.test(f))
  .flatMap((f) => doorsOf(join(src, f)).map((d) => ({ door: `${f}#${d.name}`, asks: d.asks })));

describe('every change to a way into an account', () => {
  // Catches: a new change to a password, a passkey, an authenticator, an address, a phone, a wallet, a device key or a recovery key that
  // still goes through while the account is locked or its owner froze it. Each of these doors used to decide that for itself, and some forgot.
  it('asks the one gate, or is listed here with its reason', () => {
    expect(
      doors
        .filter((d) => d.asks)
        .map((d) => d.door)
        .sort(),
    ).toEqual(ASK);
    expect(
      doors
        .filter((d) => !d.asks)
        .map((d) => d.door)
        .sort(),
    ).toEqual(Object.keys(DONT).sort());
  });
});
