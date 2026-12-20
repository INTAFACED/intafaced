#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isEntry } from '../scripts/is-entry.mjs';

const INFRA = import.meta.dirname;
const ROOT = join(INFRA, '..', '..');
export const OUT = join(INFRA, 'probe-targets.json');

export function composeConfig(file = join(ROOT, 'docker-compose.apps.yml')) {
  const env = { PATH: process.env.PATH, HOME: process.env.HOME };
  for (const k of ['DOCKER_HOST', 'DOCKER_CONFIG', 'DOCKER_CONTEXT']) if (process.env[k]) env[k] = process.env[k];
  for (const f of [file, join(ROOT, 'docker-compose.yml')]) {
    for (const [, name, op] of readFileSync(f, 'utf8').matchAll(/\$\{(\w+)(:?[-?+])?/g)) {
      if (op !== '-' && op !== ':-') env[name] = '/probe-targets-placeholder';
    }
  }
  const json = execFileSync('docker', ['compose', '-f', file, '--env-file', '/dev/null', '--profile', '*', 'config', '--format', 'json'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env,
  });
  return JSON.parse(json);
}

function urlFor(service, cmd) {
  const m = /\bhttps?:\/\/(?:127\.0\.0\.1|localhost)(?::(\d+))?(\/[^\s'"|>]*)?/.exec(cmd);
  if (!m) return null;
  return `http://${service}:${m[1] ?? '80'}${m[2] ?? '/'}`;
}

export function probeOf(service, def) {
  const hc = def.healthcheck;
  if (!hc || hc.disable || !Array.isArray(hc.test) || hc.test[0] === 'NONE') return null;
  const profiles = def.profiles ?? [];
  if (profiles.length && !profiles.includes('beta')) return null;
  const cmd = hc.test.slice(1).join(' ');
  const env = def.environment ?? {};
  if (/\btooling\/infra\/healthcheck\.mjs\b/.test(cmd)) {
    const port = env.HEALTHCHECK_PORT ?? env.HTTP_PORT ?? env.PORT ?? '3000';
    const path = env.HEALTHCHECK_PATH ?? '/health';
    if (!/^\d+$/.test(String(port)))
      throw new Error(`${service}: healthcheck.mjs port is ${port}, not a number: translate it in probe-targets.mjs`);
    return { service, module: 'http_2xx', target: `http://${service}:${port}${path}` };
  }
  if (/\bcast block-number\b/.test(cmd)) {
    const url = urlFor(service, cmd);
    if (url) return { service, module: 'evm_rpc', target: url };
  }
  if (/\bpg_isready\b/.test(cmd)) return { service, module: 'tcp_connect', target: `${service}:5432` };
  if (/\bredis-cli\b.*\bping\b/.test(cmd)) return { service, module: 'tcp_connect', target: `${service}:6379` };
  if (/\b(?:curl|wget)\b/.test(cmd)) {
    const url = urlFor(service, cmd);
    if (url) return { service, module: 'http_2xx', target: url };
  }
  throw new Error(`${service}: its healthcheck (${hc.test.join(' ')}) has no probe: translate it in tooling/infra/probe-targets.mjs`);
}

export function targetsOf(config) {
  const probes = Object.entries(config.services ?? {})
    .map(([name, def]) => probeOf(name, def))
    .filter(Boolean)
    .sort((a, b) => a.service.localeCompare(b.service));
  if (probes.length === 0) throw new Error('no service with a healthcheck was found: refusing to write an empty probe list');
  return probes.map((p) => ({ targets: [p.target], labels: { service: p.service, __param_module: p.module } }));
}

export const render = (config) =>
  `[\n${targetsOf(config)
    .map(
      (g) =>
        `  {\n    "targets": ${JSON.stringify(g.targets)},\n    "labels": ${JSON.stringify(g.labels)
          .replace(/^\{(.*)\}$/, '{ $1 }')
          .replaceAll('":', '": ')
          .replaceAll(',"', ', "')}\n  }`,
    )
    .join(',\n')}\n]\n`;

if (isEntry(import.meta.url)) {
  const text = render(composeConfig());
  if (process.argv.includes('--check')) {
    if (readFileSync(OUT, 'utf8') !== text) {
      console.error('tooling/infra/probe-targets.json is stale: run node tooling/infra/probe-targets.mjs');
      process.exit(1);
    }
  } else {
    writeFileSync(OUT, text);
  }
}
