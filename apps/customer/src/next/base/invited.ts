/**
 * The leader's link somebody came by, for as long as they haven't joined: whoever signs up by a code in another tab, or comes back a day later, finds it on
 * Home. Until somebody signs in it is nobody's; from then on it is theirs, and leaves with them (`live/left-behind.ts`).
 */
const DAYS = 30;
const NOBODYS = 'intafaced.next.invited.group';
const theirs = (user: string): string => `intafaced.next.${user}.invited-group`;
/** The part of a leader's link that names the group. A referral has a longer one, in five parts, and leads elsewhere. */
export const GROUP_CODE = /^(?![\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$)[\w-]{8,64}$/i;

export function keepInvited(user: string | null, code: string): void {
  if (!GROUP_CODE.test(code)) return;
  try {
    localStorage.setItem(user === null ? NOBODYS : theirs(user), JSON.stringify({ code, until: Date.now() + DAYS * 86_400_000 }));
  } catch {
    // A browser that keeps nothing: the address still has it.
  }
}
function readAt(key: string): string | null {
  const { code, until } = JSON.parse(localStorage.getItem(key) ?? '{}') as { code?: unknown; until?: unknown };
  if (typeof code === 'string' && GROUP_CODE.test(code) && typeof until === 'number' && until > Date.now()) return code;
  localStorage.removeItem(key);
  return null;
}
export function invitedTo(user: string | null): string | null {
  try {
    if (user === null) return readAt(NOBODYS);
    const before = readAt(NOBODYS);
    if (before) {
      localStorage.removeItem(NOBODYS);
      keepInvited(user, before);
    }
    return readAt(theirs(user));
  } catch {
    return null;
  }
}
export function forgetInvited(user: string): void {
  try {
    localStorage.removeItem(theirs(user));
    localStorage.removeItem(NOBODYS);
  } catch {
    // Then nothing was kept either.
  }
}
