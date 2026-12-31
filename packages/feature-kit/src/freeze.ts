import { selfFreezeStateSchema } from '@intafaced/contracts/identity';
import type { ServiceName } from '@intafaced/contracts/service-keys';
import { serviceCallSigner, type ServiceCallSignerOptions } from '@intafaced/contracts/service-auth-http';

/** Nobody knows whether everything of theirs is frozen, so nothing new of theirs may go. */
export class FreezeUnanswered extends Error {
  constructor(why: string, options?: ErrorOptions) {
    super(`the freeze is unknown: ${why}`, options);
    this.name = 'FreezeUnanswered';
  }
}
export type Frozen = (userId: string) => Promise<boolean>;

export interface FreezeReaderOptions {
  /** Where identity answers. */
  readonly url: string;
  /** Who asks. */
  readonly service: ServiceName;
  readonly secret: string;
  readonly s2s: ServiceCallSignerOptions['s2s'];
  readonly timeoutMs?: number;
}

/**
 * Whether somebody has frozen everything of theirs. Identity alone knows, and it is asked each time: an answer that is kept is one from before they pressed.
 * Whatever isn't its clear answer about this person throws, so nobody can take a silence for "no".
 */
export function freezeReader({ url, service, secret, s2s, timeoutMs = 1_500 }: FreezeReaderOptions): Frozen {
  const sign = serviceCallSigner({ service, audience: 'svc-identity', legacySecret: secret, s2s });
  return async (userId) => {
    const to = new URL(`${url.replace(/\/+$/, '')}/internal/self-freeze/${encodeURIComponent(userId)}`);
    let said: unknown;
    try {
      const response = await fetch(to, {
        headers: sign('', { method: 'GET', url: to, contentType: '' }),
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) throw new Error(`it answered ${response.status}`);
      said = await response.json();
    } catch (cause) {
      throw new FreezeUnanswered('identity doesn’t say', { cause });
    }
    const state = selfFreezeStateSchema.safeParse(said);
    if (!state.success || state.data.userId.toLowerCase() !== userId.toLowerCase())
      throw new FreezeUnanswered('identity said something else');
    return state.data.frozen;
  };
}
