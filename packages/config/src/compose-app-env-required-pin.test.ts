import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(import.meta.dirname, '../../..');
const read = (rel: string): string => readFileSync(resolve(ROOT, rel), 'utf8');

const ASSIGNMENT = /^\s*APP_ENV:\s*(.*)$/gm;
const REQUIRED = /^\$\{APP_ENV:\?[^}]+\}$/;

describe('compose APP_ENV has no default in real-deploy files (#4610)', () => {
  const apps = read('docker-compose.apps.yml');
  const values = [...apps.matchAll(ASSIGNMENT)].map((m) => (m[1] ?? '').trim());

  it('docker-compose.apps.yml sets APP_ENV on the shared anchor and on admin', () => {
    expect(values).toHaveLength(2);
  });

  it('every APP_ENV assignment is ${APP_ENV:?message} — refuses to start when unset', () => {
    for (const value of values) expect(value).toMatch(REQUIRED);
  });

  it('no APP_ENV default of any shape (:- or -) anywhere in the file', () => {
    expect(apps).not.toMatch(/\$\{APP_ENV:?-/);
    expect(apps).not.toMatch(/APP_ENV:\s*['"]?(dev|test|staging|prod)\b/);
  });

  it('infra-only and overlay compose files never set APP_ENV', () => {
    for (const file of ['docker-compose.yml', 'docker-compose.outreach.yml']) {
      expect(read(file), `${file} must not set APP_ENV`).not.toMatch(/\bAPP_ENV\b/);
    }
  });

  it('staging-deploy.yml passes APP_ENV into every remote docker compose call', () => {
    const wf = read('.github/workflows/staging-deploy.yml');
    expect(wf).toMatch(/APP_ENV=staging docker compose -f docker-compose\.apps\.yml up -d/);
    expect(wf).toMatch(
      /"APP_ENV='\$APP_ENV' bash -s"[^\n]*<<'REMOTE'\n\s+set -euo pipefail\n\s+cd "\$HOME\/intafaced-staging"\n\n\s+report\(\)/,
    );
  });

  it('the beta posture switch reaches every service, and is off when the host leaves it unset', () => {
    expect(apps).toMatch(/^  INTAFACED_BETA_POSTURE: \$\{INTAFACED_BETA_POSTURE:-\}$/m);
    expect(apps.match(/^\s*INTAFACED_BETA_POSTURE:/gm)).toHaveLength(1);
  });

  it('.env.example keeps the local-dev convenience (APP_ENV=dev) for platform:up', () => {
    expect(read('.env.example')).toMatch(/^APP_ENV=dev$/m);
  });
});
