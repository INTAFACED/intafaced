import { z } from 'zod';
import { signInStateSchema, type SignInState } from '@intafaced/contracts/identity';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import type { freezeReader } from './freeze.js';

const noSuch = z.object({ code: z.literal('identity.session_not_found') });

/** Nobody could say whether somebody is still signed in. */
export class SignInUnanswered extends Error {}

export interface SignInReader {
  /**
   * The sign-in that a session belongs to: whose it is, whether it is still open, and since when. Null: there is none. Fails with `SignInUnanswered` on
   * anything that isn't a clear answer.
   */
  signInOf(sessionId: string): Promise<SignInState | null>;
}

/** Asked of svc-identity itself. Signing out, "sign out everywhere" and a new password all end it, so ask right before it counts and never keep the answer. */
export function signInReader(at: Parameters<typeof freezeReader>[0]): SignInReader {
  const base = at.url.replace(/\/+$/, '');
  const sign = serviceCallSigner({ service: at.service, audience: 'svc-identity', legacySecret: at.secret, s2s: at.s2s });
  return {
    async signInOf(sessionId) {
      const url = new URL(`${base}/internal/sign-ins/${encodeURIComponent(sessionId)}`);
      let said: { status: number; json: unknown };
      try {
        const answer = await fetch(url, {
          headers: sign('', { method: 'GET', url, contentType: '' }),
          redirect: 'error',
          signal: AbortSignal.timeout(at.timeoutMs ?? 3_000),
        });
        said = { status: answer.status, json: await answer.json() };
      } catch {
        throw new SignInUnanswered('svc-identity did not say whether somebody is signed in');
      }
      if (said.status === 404 && noSuch.safeParse(said.json).success) return null;
      const { success, data } = signInStateSchema.safeParse(said.status === 200 ? said.json : null);
      if (!success) throw new SignInUnanswered(`svc-identity answered ${said.status} instead of whether somebody is signed in`);
      return data;
    },
  };
}
