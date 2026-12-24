/**
 * Starts the processes that only read (`TRADE_PART=reads`), side by side on one port, and a new one for each that ends. The whole
 * service (`index.ts`) is never started this way: it signs and sends, so there is exactly one of it.
 */
import cluster from 'node:cluster';

if (cluster.isPrimary) {
  let ending = false;
  const { env } = await import('./env.js');
  if (env.TRADE_PART !== 'reads') throw new Error('svc-trade: readers.js starts only processes that read. Set TRADE_PART=reads.');
  for (let i = 0; i < env.TRADE_READERS; i += 1) cluster.fork();
  cluster.on('exit', () => {
    if (!ending) setTimeout(() => cluster.fork(), 1_000);
    else if (Object.keys(cluster.workers ?? {}).length === 0) process.exit(0);
  });
  for (const signal of ['SIGTERM', 'SIGINT'] as const)
    process.once(signal, () => {
      ending = true;
      for (const worker of Object.values(cluster.workers ?? {})) worker?.process.kill('SIGTERM');
    });
} else await import('./index.js');
