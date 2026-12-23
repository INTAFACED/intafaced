/// <reference lib="webworker" />
import { replay, type ReplayAsk } from './account-replay';

self.onmessage = (event: MessageEvent<ReplayAsk>) => {
  self.postMessage(replay(event.data));
};
