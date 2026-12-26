/** What a service hands over: its Fastify app, or anything that closes over a plain HTTP server. */
export interface Closable {
  readonly server: { closeIdleConnections(): void };
  close(): PromiseLike<unknown>;
}

/**
 * Closes a service as soon as it has answered what it was asked. Node lets go only of connections that are idle at the moment
 * `close()` is called: one that was busy then stays open for its keep-alive after its answer, and the service hung there until
 * it was killed, with everybody waiting at the door of the new version.
 */
export async function closeWhenAnswered(app: Closable, everyMs = 50): Promise<void> {
  const letGo = setInterval(() => app.server.closeIdleConnections(), everyMs);
  try {
    await app.close();
  } finally {
    clearInterval(letGo);
  }
}
