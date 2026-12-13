/// <reference lib="webworker" />
import { signInChallengeMet, signInChallengeText } from '@intafaced/contracts/identity-signin-challenge';

self.onmessage = async (event: MessageEvent<{ token: string; bits: number }>) => {
  const { token, bits } = event.data;
  const encoder = new TextEncoder();
  for (let n = 0; ; n += 1) {
    const nonce = n.toString(36);
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(signInChallengeText(token, nonce))));
    if (signInChallengeMet(digest, bits)) {
      self.postMessage({ nonce });
      return;
    }
    if (n % 2000 === 1999) self.postMessage({ tries: n + 1 });
  }
};
