/**
 * Compose trust-proxy pin.
 *
 * vendor-shell (nginx) is the sole public entry point in docker-compose.apps.yml
 * and proxies /api/ to svc-edge and /ws/ to svc-ws. Without a fixed proxy IP
 * passed via EDGE_TRUST_PROXY and WS_TRUST_PROXY, every caller behind nginx
 * shares one rate-limit / per-IP bucket.
 *
 * EDGE_GEO_COUNTRY_HEADER stays unset in compose until nginx strips caller
 * headers and stamps a country from a trusted source.
 */
import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { composeServiceBlock } from '@intafaced/config/compose';
import { loadEdgeEnv } from './testing/env-load-fixture.js';

const ROOT = resolve(import.meta.dirname, '../../..');
const APPS_COMPOSE = resolve(ROOT, 'docker-compose.apps.yml');
const INFRA_COMPOSE = resolve(ROOT, 'docker-compose.yml');

function fixedIpv4Of(serviceBlock: string): string | null {
  const m = /^\s+ipv4_address:\s*([0-9.]+)\s*$/m.exec(serviceBlock);
  return m?.[1] ?? null;
}

describe('compose trust-proxy wiring for vendor-shell -> svc-edge & svc-ws', () => {
  const apps = readFileSync(APPS_COMPOSE, 'utf8');
  const infra = readFileSync(INFRA_COMPOSE, 'utf8');
  const shellBlock = composeServiceBlock(apps, 'vendor-shell');
  const edgeBlock = composeServiceBlock(apps, 'svc-edge');
  const wsBlock = composeServiceBlock(apps, 'svc-ws');

  it('gives vendor-shell a fixed IPv4 address on the front network alone', () => {
    const ip = fixedIpv4Of(shellBlock);
    expect(ip, 'vendor-shell must declare a fixed ipv4_address').not.toBeNull();
    expect(isIP(ip!)).toBe(4);
    expect(shellBlock).toMatch(/^\s{4}networks:\s*$/m);
    expect(shellBlock).toMatch(/^\s{6}front:\s*$/m);
    // Keeping vendor-shell off `default` guarantees its TCP peer to svc-edge and
    // svc-ws is always its fixed `front` address, never a dynamic `default` IP.
    expect(shellBlock).not.toMatch(/^\s{6}(?:-\s*)?default(?::|\s*$)/m);
    expect(infra).toMatch(/^networks:\s*$/m);
    expect(infra).toMatch(/^\s{2}front:\s*$/m);
    expect(composeServiceBlock(infra, 'blackbox-exporter')).toMatch(/^\s{6}-\s*front\s*$/m);
  });

  it('passes EDGE_TRUST_PROXY set to vendor-shell fixed IP into svc-edge and joins front', () => {
    const ip = fixedIpv4Of(shellBlock);
    expect(ip).not.toBeNull();
    const escaped = ip!.replaceAll('.', '\\.');
    const edgeRe = new RegExp(`^\\s{6}EDGE_TRUST_PROXY:\\s*\\$\\{EDGE_TRUST_PROXY:-${escaped}\\}\\s*$`, 'gm');
    expect(edgeBlock.match(edgeRe)).toHaveLength(1);
    expect(edgeBlock).toMatch(/^\s{4}networks:\s*$/m);
    expect(edgeBlock).toMatch(/^\s{6}-\s*default\s*$/m);
    expect(edgeBlock).toMatch(/^\s{6}-\s*front\s*$/m);
  });

  it('passes WS_TRUST_PROXY set to vendor-shell fixed IP into svc-ws and joins front', () => {
    const ip = fixedIpv4Of(shellBlock);
    expect(ip).not.toBeNull();
    const escaped = ip!.replaceAll('.', '\\.');
    const wsRe = new RegExp(`^\\s{6}WS_TRUST_PROXY:\\s*\\$\\{WS_TRUST_PROXY:-${escaped}\\}\\s*$`, 'gm');
    expect(wsBlock.match(wsRe)).toHaveLength(1);
    expect(wsBlock).toMatch(/^\s{4}networks:\s*$/m);
    expect(wsBlock).toMatch(/^\s{6}-\s*default\s*$/m);
    expect(wsBlock).toMatch(/^\s{6}-\s*front\s*$/m);
  });

  it('does not set EDGE_GEO_COUNTRY_HEADER in compose and documents why geo stays unresolved', () => {
    expect(edgeBlock).not.toMatch(/^\s*EDGE_GEO_COUNTRY_HEADER:/m);
    expect(edgeBlock).toMatch(/EDGE_GEO_COUNTRY_HEADER.*unresolved|geo.*unresolved/is);
  });

  it('env.ts keeps unset/blank EDGE_TRUST_PROXY undefined and rejects booleans, hop counts and bad CIDRs', async () => {
    for (const blank of [undefined, '', '   ']) {
      expect((await loadEdgeEnv({ EDGE_TRUST_PROXY: blank })).EDGE_TRUST_PROXY).toBeUndefined();
    }
    for (const valid of ['172.30.0.10', '127.0.0.1', '10.0.0.0/8', '172.30.0.10, 10.0.0.0/8', '::1', 'fd00::/8']) {
      expect((await loadEdgeEnv({ EDGE_TRUST_PROXY: valid })).EDGE_TRUST_PROXY).toBe(valid);
    }
    for (const invalid of ['true', 'false', '1', '0', '2', 'loopback', '0.0.0.0/0', '::/0', '10.0.0.0/33', '127.0.0.1,', 'not-an-ip']) {
      await expect(loadEdgeEnv({ EDGE_TRUST_PROXY: invalid }), invalid).rejects.toThrow(/EDGE_TRUST_PROXY/);
    }
  });
});
