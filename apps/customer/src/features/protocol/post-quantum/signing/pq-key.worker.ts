import { publicKeyFrom, signFrom } from './pq-key';

/** The passkey's PRF secret, and the message to sign when there is one (J-wallet-27 #4); answers the public key, or it and the signature. */
self.onmessage = async (event: MessageEvent<ArrayBuffer | { secret: ArrayBuffer; message: Uint8Array }>) => {
  const data = event.data;
  self.postMessage(data instanceof ArrayBuffer ? await publicKeyFrom(data) : await signFrom(data.secret, data.message));
};
