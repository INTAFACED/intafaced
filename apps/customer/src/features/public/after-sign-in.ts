/** What a sign-in at `url` still has to do once the person is in: say how many recovery codes are `left` if it spent one, then open `next`. */
export type AfterSignIn = { url: string; next: string; left?: number };
export const spentCodeIn = (after: AfterSignIn | null) => (after?.left === undefined ? null : { ...after, left: after.left });

let carried: (AfterSignIn & { userId: string }) | null = null;

/**
 * Whoever signs in while another person is still signed in gets the page made anew in that moment (app/Shell.tsx), so what the form
 * keeps for itself is gone. This waits for the new page, and only for the person who signed in.
 */
export function carry(userId: string, after: AfterSignIn): void {
  carried = { userId, ...after };
}

export function carriedFor(userId: string | null): AfterSignIn | null {
  return carried && carried.userId === userId && carried.url === location.href ? carried : null;
}

/** The page is made anew at the same address. At any other one the person has gone on. */
export function dropCarried(): void {
  if (carried?.url !== location.href) carried = null;
}
