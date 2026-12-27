/** Which leader's link opened the invitation that stands. The address says it; while something lies over the page, the last one it said counts. */
import type { Visit } from './house.ts';

const LINK = /^\/join\/([^/]+)\/*$/;
let code: string | null = null;

/** `at`: where the house says they are, for when the address is the door's. */
export function invitedTo(at?: Visit): string | null {
  const said = typeof location === 'undefined' ? null : LINK.exec(location.pathname)?.[1];
  if (said) code = said;
  else if (at?.room === 'group' && at.part) code = at.part;
  return code;
}
