import { startFrom } from './start.js';

/** The venue's own process: `node packages/venue-hyperliquid/dist/serve.js`. It says why it doesn't start, and never what it was given. */
try {
  const { server, url, venue } = await startFrom(process.env);
  process.stdout.write(`${JSON.stringify({ msg: 'venue.listening', url, venue: venue.venue.id })}\n`);
  for (const signal of ['SIGTERM', 'SIGINT'] as const)
    process.once(signal, () => {
      server.close(() => process.exit(0));
      server.closeIdleConnections();
    });
} catch (error) {
  process.stderr.write(`${JSON.stringify({ msg: 'venue.refused', why: error instanceof Error ? error.message : String(error) })}\n`);
  process.exit(1);
}
