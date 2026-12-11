import { existsSync } from 'node:fs';

if (!existsSync(new URL('../../../services/svc-matching/src/env.ts', import.meta.url))) {
  console.error('env-probe: services/svc-matching no longer exists; nothing to probe.');
  process.exit(2);
}

const vars = JSON.parse(process.env.MATCHING_ENV_PROBE ?? '{}');
for (const k of Object.keys(process.env)) if (k !== 'PATH' && k !== 'TZ') delete process.env[k];
Object.assign(process.env, vars);
try {
  const m = await import('../../../services/svc-matching/src/env.ts');
  process.stdout.write(JSON.stringify({ ok: { env: m.env } }));
} catch (err) {
  process.stdout.write(JSON.stringify({ refused: err instanceof Error ? err.message : String(err) }));
}
