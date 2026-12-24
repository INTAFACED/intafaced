import { IDENTITY_AUTH_VISITOR_FRONT } from '@intafaced/contracts/identity-auth-procedures';
import type { SessionRefresher } from './session-restore';

const ASK = `/api/${IDENTITY_AUTH_VISITOR_FRONT.module}/trpc/${IDENTITY_AUTH_VISITOR_FRONT.path}`;
const LOADED_FOR_IT = 'intafaced.outer-login.loaded';
const LET_IT_REST_MS = 60_000;

/** Our services never answer with a redirect, so one can only come from a login that stands in front of them. */
async function isOver(): Promise<boolean> {
  try {
    return (await fetch(ASK, { redirect: 'manual', cache: 'no-store' })).type === 'opaqueredirect';
  } catch {
    return false;
  }
}

let asking: Promise<void> | null = null;
/**
 * The beta stands behind a login of its own, which runs out by itself. In a tab that stayed open every answer then goes missing, as if
 * our services were down, and it would wait for ever: only loading the page leads through that login again, and back to this address.
 */
export function throughTheOuterLogin(): Promise<void> {
  return (asking ??= (async () => {
    if (!(await isOver())) return;
    try {
      // Without this rest, a browser that login never lets through would load the page for ever.
      if (Date.now() - Number(sessionStorage.getItem(LOADED_FOR_IT) ?? 0) < LET_IT_REST_MS) return;
      sessionStorage.setItem(LOADED_FOR_IT, String(Date.now()));
    } catch {
      return;
    }
    location.reload();
  })().finally(() => (asking = null)));
}

/** A refresher that looks at the outer login each time nobody could say who this is. */
export const mindingTheOuterLogin = (refresher: SessionRefresher): SessionRefresher => ({
  ...refresher,
  refresh: (options) =>
    refresher.refresh(options).then((outcome) => {
      if (outcome.kind === 'unavailable') void throughTheOuterLogin();
      return outcome;
    }),
});
