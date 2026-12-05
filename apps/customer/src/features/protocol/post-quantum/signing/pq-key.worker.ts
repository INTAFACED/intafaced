import { publicKeyFrom } from './pq-key';

self.onmessage = async (event: MessageEvent<ArrayBuffer>) => {
  self.postMessage(await publicKeyFrom(event.data));
};
