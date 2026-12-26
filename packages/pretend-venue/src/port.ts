import type { Server } from 'node:http';

/** The port a server of ours listens on. */
export function portOf(server: Server): number {
  const at = server.address();
  if (at === null || typeof at === 'string') throw new Error('it does not listen on a port');
  return at.port;
}
