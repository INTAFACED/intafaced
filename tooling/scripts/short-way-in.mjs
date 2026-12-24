import { createHash } from 'node:crypto';

// The beta asks for less than a real customer is asked for (project-state decision PR #5549, point 6), and for no ID and no
// second confirmation (project-state decision PR #5589). The stack behind a
// public link takes the short way by itself; LOCAL_STACK_SHORT_WAY_IN=off brings the full way back there, for the launch
// check, and =on gives a stack without a public link the short one.
// The services refuse to start with any of these settings where the money isn't TEST money (packages/config/src/beta-shortcuts.ts,
// crates/service-kit/src/env.rs).
export const REMEMBERED = Object.freeze({ INTAFACED_BETA_SHORTCUT_REMEMBER_DAYS: '90' });
export const OPEN_LEVEL = Object.freeze({ INTAFACED_BETA_SHORTCUT_LEVEL: 'full' });
export const NOT_ASKED_AGAIN = Object.freeze({ INTAFACED_BETA_SHORTCUT_CONFIRM: 'skip' });

export function shortWayIn(publicOrigin, env = process.env) {
  const raw = env.LOCAL_STACK_SHORT_WAY_IN ?? '';
  if (raw !== '' && raw !== 'on' && raw !== 'off') throw new Error(`LOCAL_STACK_SHORT_WAY_IN must be on or off, not "${raw}"`);
  return raw === '' ? Boolean(publicOrigin) : raw === 'on';
}

/** What the front behind the outer login and svc-identity share: a ticket signed with it names who passed that login. */
export const outerLoginKey = (secrets) => createHash('sha256').update(`beta outer login\0${secrets.internal}`).digest('hex');

/** The answers to the sign-up questions the beta doesn't ask. Nobody real has them, and the TEST lists still check them. */
const TEST_PERSON = Object.freeze({ label: 'TEST', legalName: 'TEST Beta Person', country: 'DE', dateOfBirth: '1990-05-01' });

export const outerLogin = (secrets) => ({
  INTAFACED_BETA_SHORTCUT_OUTER_LOGIN_KEY: outerLoginKey(secrets),
  INTAFACED_BETA_SHORTCUT_TEST_PERSON: JSON.stringify(TEST_PERSON),
});

/** New wallets are made at the stack's TEST provider, which signs for their owner without a passkey. */
export const NO_PASSKEY = Object.freeze({ INTAFACED_BETA_SHORTCUT_TEST_WALLET: 'no-passkey' });
