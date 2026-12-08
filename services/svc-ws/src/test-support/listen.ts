import type { Server } from 'node:http';
import type { Socket } from 'node:net';

/**
 * Listen on a free loopback port and hand back a teardown that never waits on a peer. `server.close()` alone waits for
 * every accepted socket, and `closeAllConnections()` misses one handed to an `upgrade` listener, so a stray connection
 * (another test file's client reaching a reused port, or an upgrade for a path no gateway owns) holds a teardown past its
 * 30 s hook budget. This teardown destroys every socket the server accepted, then closes it.
 */
export async function listenForTest(server: Server): Promise<{ port: number; close(): Promise<void> }> {
  const sockets = new Set<Socket>();
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No test port');
  return {
    port: address.port,
    async close() {
      const closed = new Promise<void>((resolve) => server.close(() => resolve()));
      for (const socket of sockets) socket.destroy();
      await closed;
    },
  };
}
