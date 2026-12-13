import { type SignInChallenge, type SignInChallengeProof } from '@intafaced/contracts/identity-signin-challenge';
import type { ApiClient, ApiResult } from '../../shared/api';
import { IDENTITY_AUTH_CHALLENGE } from '@intafaced/contracts/identity-auth-procedures';

export function fetchSignInChallenge(api: ApiClient, signal?: AbortSignal): Promise<ApiResult<SignInChallenge>> {
  return api.call(IDENTITY_AUTH_CHALLENGE, undefined, signal ? { signal } : {});
}

export function solveSignInChallenge(
  challenge: SignInChallenge,
  signal: AbortSignal,
  onProgress: (tries: number) => void,
): Promise<SignInChallengeProof> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./signin-challenge.worker.ts', import.meta.url), { type: 'module' });
    const expiry = setTimeout(
      () => {
        signal.removeEventListener('abort', stop);
        worker.terminate();
        reject(new Error('challenge expired before it was solved'));
      },
      Math.max(0, Date.parse(challenge.expiresAt) - Date.now()),
    );
    const stop = () => {
      clearTimeout(expiry);
      worker.terminate();
      reject(new DOMException('aborted', 'AbortError'));
    };
    if (signal.aborted) return stop();
    signal.addEventListener('abort', stop, { once: true });
    worker.onmessage = (event: MessageEvent<{ nonce?: string; tries?: number }>) => {
      if (event.data.tries !== undefined) onProgress(event.data.tries);
      if (event.data.nonce !== undefined) {
        clearTimeout(expiry);
        signal.removeEventListener('abort', stop);
        worker.terminate();
        resolve({ token: challenge.token, nonce: event.data.nonce });
      }
    };
    worker.onerror = (event) => {
      clearTimeout(expiry);
      signal.removeEventListener('abort', stop);
      worker.terminate();
      reject(new Error(event.message || 'challenge worker failed'));
    };
    worker.postMessage({ token: challenge.token, bits: challenge.bits });
  });
}
