/**
 * The place that a leader keeps for somebody, by the link they were sent (`/pay/<code>?for=<invite>`). It is taken out of the address at once, so nobody
 * passes their own place on with the link, and kept in this browser until it is used: whoever comes back by the same page still has it.
 */
const KEPT = 'if.getpaid.for',
  FITS = /^[\w-]{1,40}$/;
/** A browser that keeps nothing still knows it as long as this page is open. */
const memory = new Map<string, string>();
const all = (): Record<string, unknown> => {
  try {
    return { ...(JSON.parse(localStorage.getItem(KEPT) ?? '{}') as object) };
  } catch {
    return {};
  }
};
export function inviteFor(code: string): string | undefined {
  const has = memory.get(code) ?? all()[code];
  return typeof has === 'string' && FITS.test(has) ? has : undefined;
}
/** Null: it was used, or they come as somebody new. */
export function keepInvite(code: string, invite: string | null): void {
  const { [code]: _, ...others } = all();
  if (invite === null) memory.delete(code);
  else if (FITS.test(invite)) memory.set(code, invite);
  else return;
  try {
    localStorage.setItem(KEPT, JSON.stringify(invite === null ? others : { ...others, [code]: invite }));
  } catch {
    /* only this page has it */
  }
}
/** What the address of the pay page brought. */
export function takeInvite(code: string): string | undefined {
  const { pathname, search, hash } = location,
    said = new URLSearchParams(search),
    invite = said.get('for');
  if (invite !== null) {
    said.delete('for');
    history.replaceState(history.state, '', `${pathname}${said.size > 0 ? `?${said}` : ''}${hash}`);
    keepInvite(code, invite);
  }
  return inviteFor(code);
}
/** The same in our own app, where it stood behind the code of the link: `buy-<code>.<invite>.<months>`. */
export function takeInviteOf(at: string): void {
  const [, code, invite, more = ''] = /^buy-([\w-]+)\.([\w-]+)(\..*)?$/.exec(at) ?? [];
  if (code === undefined || invite === undefined) return;
  keepInvite(code, invite);
  const { pathname, search, hash } = location;
  history.replaceState(
    history.state,
    '',
    `${pathname.replace(`buy-${code}.${invite}`, `buy-${code}${more === '' ? '' : '.'}`)}${search}${hash}`,
  );
}
