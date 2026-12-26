/** What a service hands over: its Fastify app, or anything that closes over a plain HTTP server. */
export interface Closable {
  readonly server: { closeIdleConnections(): void; closeAllConnections(): void };
  close(): PromiseLike<unknown>;
}

/**
 * Closes a service as soon as it has answered what it was asked. Node lets go only of connections that are idle at the moment
 * `close()` is called: one that was busy then stays open for its keep-alive after its answer, and the service hung there until
 * it was killed, with everybody waiting at the door of the new version.
 *
 * `reads`: what is only read is waited for no longer than `waitMs`, once `writes` says that nothing is open that may change something.
 * Whoever read asks again. One slow read held the door shut for the whole ten seconds until the kill, with every order waiting at it.
 */
export async function closeWhenAnswered(
  app: Closable,
  everyMs = 50,
  reads?: { readonly waitMs: number; readonly writes: () => number },
): Promise<void> {
  const since = Date.now();
  const letGo = setInterval(() => {
    if (reads && Date.now() - since >= reads.waitMs && reads.writes() === 0) app.server.closeAllConnections();
    else app.server.closeIdleConnections();
  }, everyMs);
  try {
    await app.close();
  } finally {
    clearInterval(letGo);
  }
}

/** Counts the requests that may change something and aren't answered yet. `heard` goes into the service's first hook. */
export function openWrites(): {
  heard(method: string, answer: { once(event: 'close', then: () => void): unknown }): void;
  count(): number;
} {
  let open = 0;
  return {
    heard(method, answer) {
      if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return;
      open += 1;
      answer.once('close', () => (open -= 1));
    },
    count: () => open,
  };
}
