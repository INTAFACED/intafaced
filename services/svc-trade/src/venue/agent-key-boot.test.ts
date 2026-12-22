import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { encodeVenueWire, type UserVenueAgent, type UserVenueDescriptor } from '@intafaced/venue-contracts';
import type { Sql } from 'postgres';

const HERE = dirname(fileURLToPath(import.meta.url));
const TRADE_PROFILE = JSON.parse(readFileSync(resolve(HERE, '../../../../tooling/profiles/test-owner-values/trade.json'), 'utf8')) as {
  values: { TRADE_AGENT_KEY_SEED: { value: string } };
};
const PUBLIC_TEST_SEED = TRADE_PROFILE.values.TRADE_AGENT_KEY_SEED.value;
const MINTED_SECRET_SEED = 'a'.repeat(64);
const USER_ID = '11111111-1111-4111-8111-111111111111';
const OWNER = '0x00000000000000000000000000000000000000a1';

interface MockApprovalRow {
  user_id: string;
  business_key: string;
  owner: string;
  sub_account: string | null;
  agent_address: string;
  agent_name: string;
}

async function startStubVenue(
  descriptor: UserVenueDescriptor,
  agents: readonly UserVenueAgent[] = [],
  asked: Promise<void> = Promise.resolve(),
): Promise<{ url: string; close: () => Promise<void> }> {
  const server: Server = createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/venue') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ venue: descriptor, chainId: 421614 }));
      return;
    }
    if (req.method === 'POST' && req.url === '/agents') {
      await asked;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(encodeVenueWire({ venueId: descriptor.id, value: agents, asOf: new Date('2026-12-02T00:00:00.000Z') })));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('expected TCP address');
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>((ok, fail) => server.close((err) => (err ? fail(err) : ok()))),
  };
}

function fakeSql(approvalRows: readonly MockApprovalRow[] = []): Sql {
  const fn = (strings: TemplateStringsArray) => {
    const text = strings.join('?');
    if (text.includes('trade.user_venue_actions') && text.includes("kind = 'approve_agent'")) {
      return Promise.resolve([...approvalRows]);
    }
    return Promise.resolve([]);
  };
  return fn as never;
}

const ENV_KEYS = [
  'APP_ENV',
  'INTAFACED_BETA_POSTURE',
  'INTAFACED_SCREENING_FAIL_CLOSED',
  'NODE_ENV',
  'DATABASE_URL',
  'PGPASSWORD',
  'INTERNAL_SERVICE_SECRET',
  'JWT_ACCESS_SECRET',
  'EDGE_PRINCIPAL_SECRET',
  'IDENTITY_ADMISSION_SECRET',
  'INTERNAL_SERVICE_BODY_BIND',
  'TRADE_USER_VENUE_URL',
  'TRADE_USER_VENUE_URLS',
  'TRADE_USER_VENUE_TEST_LISTINGS',
  'TRADE_AGENT_KEY_SEED',
] as const;

const CI_LOCAL_CHAIN_ENV = /(?:^|_)(?:RPC|BUNDLER)(?:_|$)|(?:^|_)(?:INDEXER|PROTOCOL|CHAIN)_WS_URL$|CHAIN_URL$/i;

describe('svc-trade boot refusal of the public TEST agent key seed off the simulator (#12383)', () => {
  const saved = new Map<string, string | undefined>();
  const servers: Array<() => Promise<void>> = [];

  function saveEnv() {
    for (const k of ENV_KEYS) {
      if (!saved.has(k)) saved.set(k, process.env[k]);
    }
    for (const k of Object.keys(process.env)) {
      if (CI_LOCAL_CHAIN_ENV.test(k)) {
        if (!saved.has(k)) saved.set(k, process.env[k]);
        delete process.env[k];
      }
    }
  }

  afterEach(async () => {
    while (servers.length) await servers.pop()!();
    for (const [k, v] of saved) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    saved.clear();
    vi.restoreAllMocks();
    vi.resetModules();
  });

  async function bootWith(opts: {
    venueUrl: string;
    seed: string;
    appEnv?: string;
    betaPosture?: string;
    approvalRows?: readonly MockApprovalRow[];
  }) {
    saveEnv();
    process.env.APP_ENV = opts.appEnv ?? 'dev';
    delete process.env.INTAFACED_SCREENING_FAIL_CLOSED;
    if (opts.betaPosture !== undefined) process.env.INTAFACED_BETA_POSTURE = opts.betaPosture;
    else delete process.env.INTAFACED_BETA_POSTURE;
    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = 'postgres://svc_trade@127.0.0.1:5432/svc_trade_test';
    process.env.PGPASSWORD = 'unit-pass-not-a-secret-0123456789';
    process.env.INTERNAL_SERVICE_SECRET = '1'.repeat(64);
    process.env.JWT_ACCESS_SECRET = '2'.repeat(64);
    process.env.EDGE_PRINCIPAL_SECRET = '3'.repeat(64);
    process.env.IDENTITY_ADMISSION_SECRET = '4'.repeat(64);
    process.env.INTERNAL_SERVICE_BODY_BIND = 'require';
    process.env.TRADE_USER_VENUE_URL = opts.venueUrl;
    process.env.TRADE_USER_VENUE_URLS = '';
    process.env.TRADE_USER_VENUE_TEST_LISTINGS = '';
    process.env.TRADE_AGENT_KEY_SEED = opts.seed;

    vi.resetModules();
    const { wireUserVenue } = await import('./wire.js');
    const app = Fastify({ logger: false });
    const wiring = wireUserVenue({
      app,
      sql: fakeSql(opts.approvalRows),
      bus: { publish: async () => ({}) as never },
      stepUp: { require: async () => undefined } as never,
      perks: { perksOf: async () => ({ tier: 'regular', feeDiscountBps: 0 }) } as never,
    });
    try {
      await wiring.startAtBoot();
    } finally {
      await app.close();
    }
  }

  it('refuses to start with the public TEST phrase on a partner-sandbox venue (e.g. Hyperliquid testnet), even in APP_ENV=dev', async () => {
    const venue = await startStubVenue({
      id: 'hyperliquid-testnet',
      displayName: 'TEST venue (testnet)',
      kind: 'external-dex',
      sequencedDepth: false,
      proofLevel: 'partner-sandbox',
    });
    servers.push(venue.close);

    await expect(bootWith({ venueUrl: venue.url, seed: PUBLIC_TEST_SEED, appEnv: 'dev' })).rejects.toMatchObject({
      code: 'trade.public_agent_key_seed',
    });
    await expect(bootWith({ venueUrl: venue.url, seed: `  ${PUBLIC_TEST_SEED}  `, appEnv: 'dev' })).rejects.toMatchObject({
      code: 'trade.public_agent_key_seed',
    });
  });

  it('refuses to start with the public TEST phrase on a live venue', async () => {
    const venue = await startStubVenue({
      id: 'hyperliquid',
      displayName: 'Hyperliquid',
      kind: 'external-dex',
      sequencedDepth: false,
      proofLevel: 'live',
    });
    servers.push(venue.close);

    await expect(bootWith({ venueUrl: venue.url, seed: PUBLIC_TEST_SEED, appEnv: 'dev' })).rejects.toMatchObject({
      code: 'trade.public_agent_key_seed',
    });
    await expect(bootWith({ venueUrl: venue.url, seed: PUBLIC_TEST_SEED, appEnv: 'prod' })).rejects.toMatchObject({
      code: 'trade.public_agent_key_seed',
    });
  });

  it('allows the public TEST phrase on the in-memory TEST simulator in APP_ENV=dev', async () => {
    const venue = await startStubVenue({
      id: 'test-venue-sim',
      displayName: 'TEST venue simulator',
      kind: 'external-dex',
      sequencedDepth: true,
      proofLevel: 'simulator',
    });
    servers.push(venue.close);

    await expect(bootWith({ venueUrl: venue.url, seed: PUBLIC_TEST_SEED, appEnv: 'dev' })).resolves.toBeUndefined();
  });

  it('allows a minted per-host secret seed (or blank) on a partner-sandbox or live venue', async () => {
    const sandbox = await startStubVenue({
      id: 'hyperliquid-testnet',
      displayName: 'TEST venue (testnet)',
      kind: 'external-dex',
      sequencedDepth: false,
      proofLevel: 'partner-sandbox',
    });
    const live = await startStubVenue({
      id: 'hyperliquid',
      displayName: 'Hyperliquid',
      kind: 'external-dex',
      sequencedDepth: false,
      proofLevel: 'live',
    });
    servers.push(sandbox.close, live.close);

    await expect(bootWith({ venueUrl: sandbox.url, seed: MINTED_SECRET_SEED, appEnv: 'dev' })).resolves.toBeUndefined();
    await expect(
      bootWith({ venueUrl: sandbox.url, seed: MINTED_SECRET_SEED, appEnv: 'staging', betaPosture: 'test-networks' }),
    ).resolves.toBeUndefined();
    await expect(bootWith({ venueUrl: sandbox.url, seed: '', appEnv: 'dev' })).resolves.toBeUndefined();
    await expect(bootWith({ venueUrl: live.url, seed: MINTED_SECRET_SEED, appEnv: 'prod' })).resolves.toBeUndefined();
  });

  // Catches: svc-trade waiting for the venue's answer about old test keys before it serves (45 seconds at every start of
  // the beta), or a start that no longer reports a key anyone can sign with; both only show on a venue that answers late.
  it('reports any public-seed agent key still live on a non-simulator venue for revocation, without holding the start', async () => {
    const publicProtectionAddr = privateKeyToAccount(
      keccak256(toHex(`intafaced protection key\u0000${PUBLIC_TEST_SEED}\u0000${USER_ID}\u0000${OWNER}`)),
    ).address.toLowerCase();
    const lines: string[] = [];
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      lines.push(String(chunk));
      return true;
    });

    let started = () => {};
    const liveVenue = await startStubVenue(
      {
        id: 'hyperliquid-testnet',
        displayName: 'TEST venue (testnet)',
        kind: 'external-dex',
        sequencedDepth: false,
        proofLevel: 'partner-sandbox',
      },
      [{ address: publicProtectionAddr, name: 'protections', validUntil: null }],
      new Promise<void>((ok) => (started = ok)),
    );
    servers.push(liveVenue.close);

    await bootWith({
      venueUrl: liveVenue.url,
      seed: MINTED_SECRET_SEED,
      appEnv: 'dev',
      approvalRows: [
        {
          user_id: USER_ID,
          business_key: `protection-agent:${OWNER}:${publicProtectionAddr}`,
          owner: OWNER,
          sub_account: null,
          agent_address: publicProtectionAddr,
          agent_name: 'protections',
        },
      ],
    });

    started();

    const warning = await vi.waitFor(() => {
      const line = lines.find((l) => l.includes('"trade.public_agent_key_still_approved"'));
      expect(line).toBeDefined();
      return JSON.parse(line!) as Record<string, unknown>;
    });
    expect(warning).toMatchObject({
      level: 'warn',
      venueId: 'hyperliquid-testnet',
      owner: OWNER,
      agentAddress: publicProtectionAddr,
      agentName: 'protections',
      kind: 'protections',
      action: 'revoke_agent',
    });
  });
});
