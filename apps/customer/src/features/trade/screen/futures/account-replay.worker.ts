/// <reference lib="webworker" />
import { replay } from './account-replay';
import type { ReplayWorkerRequest, ReplayWorkerResponse } from './account-replay-run';

self.onmessage = (event: MessageEvent<ReplayWorkerRequest>) => {
  const { id, ask } = event.data;
  try {
    const response: ReplayWorkerResponse = { id, result: replay(ask) };
    self.postMessage(response);
  } catch (error) {
    const response: ReplayWorkerResponse = {
      id,
      error: error instanceof Error ? error.message : String(error),
    };
    self.postMessage(response);
  }
};
