import { publicKeyFrom, signFrom } from './pq-key';

self.onmessage = async (event: MessageEvent<ArrayBuffer | { secret: ArrayBuffer; message: Uint8Array }>) => {
  const data = event.data;
  self.postMessage(data instanceof ArrayBuffer ? await publicKeyFrom(data) : await signFrom(data.secret, data.message));
};
