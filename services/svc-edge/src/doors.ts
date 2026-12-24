/**
 * Starts the public door in several processes on one port (`EDGE_DOORS`), and a new one for each that ends. What has to be counted once
 * is counted here (shared-counts.ts), and all of them follow the same kill switches (`KillSwitchState`).
 * The operators' part, which writes files, is one process of its own on the next port, and the public port doesn't have it.
 */
import cluster from 'node:cluster';
import { env } from './env.js';
import { answerDoors } from './shared-counts.js';

if (cluster.isPrimary) {
  answerDoors();
  let ending = false;
  const parts = new Map<number, Record<string, string>>();
  const open = (part: Record<string, string>) => void parts.set(cluster.fork(part).id, part);
  open({ EDGE_PART: 'operators', HTTP_PORT: String(env.HTTP_PORT + 1) });
  for (let i = 0; i < env.EDGE_DOORS; i += 1) open({ EDGE_PART: 'public' });
  cluster.on('exit', (gone) => {
    const part = parts.get(gone.id);
    parts.delete(gone.id);
    if (!ending && part) setTimeout(() => !ending && open(part), 500);
    else if (parts.size === 0) process.exit(0);
  });
  for (const signal of ['SIGTERM', 'SIGINT'] as const)
    process.once(signal, () => {
      ending = true;
      if (parts.size === 0) process.exit(0);
      for (const door of Object.values(cluster.workers ?? {})) door?.process.kill('SIGTERM');
    });
} else await import('./index.js');
