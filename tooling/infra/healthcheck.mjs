#!/usr/bin/env node
/**
 * External: Node 18+ resolves `localhost` to ::1 first while Fastify binds 0.0.0.0 (IPv4), so `localhost` can fail in a container with IPv6.
 */

const port = process.env.HEALTHCHECK_PORT ?? process.env.HTTP_PORT ?? process.env.PORT ?? '3000';
const path = process.env.HEALTHCHECK_PATH ?? '/health';
const url = `http://127.0.0.1:${port}${path}`;

const controller = new AbortController();
const timer = setTimeout(() => controller.abort(), 3_000);

try {
  const response = await fetch(url, { signal: controller.signal });
  if (!response.ok) {
    console.error(`${url} -> ${response.status}`);
    process.exit(1);
  }
  process.exit(0);
} catch (err) {
  console.error(`${url} -> ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
} finally {
  clearTimeout(timer);
}
