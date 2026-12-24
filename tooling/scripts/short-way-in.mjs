// The beta asks for less than a real customer is asked for (project-state decision PR #5549, point 6). The stack behind a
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
