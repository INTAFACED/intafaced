import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { canonicalInvite, generateFounderInvites, hashInvite, parseInviteExpiry } from './founder-enrolment.js';

const here = dirname(fileURLToPath(import.meta.url));
const serviceDir = join(here, '..', '..');
const GROUPED = /^([A-Z2-7]{4}-){7}[A-Z2-7]{4}$/;

describe('generateFounderInvites', () => {




  it('the script prints two grouped codes plus the two env lines, and nothing else needs a network or a file', () => {
    const stdout = execFileSync(process.execPath, ['--import', 'tsx', 'scripts/founder-invites.ts'], {
      cwd: serviceDir,
      encoding: 'utf8',
      env: { PATH: process.env.PATH ?? '' },
    });
    const codes = stdout.match(/Invite \d: (\S+)/g)?.map((l) => l.split(': ')[1]!) ?? [];
    expect(codes).toHaveLength(2);
    for (const code of codes) expect(code).toMatch(GROUPED);
    const hashes = /^IDENTITY_FOUNDER_INVITE_HASHES=([0-9a-f]{64}),([0-9a-f]{64})$/m.exec(stdout);
    const expiry = /^IDENTITY_FOUNDER_INVITE_EXPIRES_AT=(\S+)$/m.exec(stdout);
    expect(hashes).not.toBeNull();
    expect(expiry).not.toBeNull();
    expect(hashInvite(canonicalInvite(codes[0]!))).toBe(hashes![1]);
    expect(hashInvite(canonicalInvite(codes[1]!))).toBe(hashes![2]);
    expect(parseInviteExpiry(expiry![1])!.getTime() - Date.now()).toBeGreaterThan(71 * 3_600_000);
    for (const line of stdout.split('\n').filter((l) => l.startsWith('IDENTITY_'))) {
      for (const code of codes) expect(line).not.toContain(canonicalInvite(code));
    }
  });


  it('the invite library loads no network, file, process or database module and reads no settings', async () => {
    const loaded: string[] = [];
    const watched = [
      'node:fs',
      'node:net',
      'node:http',
      'node:https',
      'node:child_process',
      'node:dgram',
      'node:dns',
      'node:tls',
      'postgres',
    ];
    for (const name of watched)
      vi.doMock(name, () => {
        loaded.push(name);
        return {};
      });
    vi.resetModules();
    const savedEnv = process.env;
    const savedFetch = globalThis.fetch;
    const envReads: string[] = [];
    const requests: string[] = [];
    try {
      // External: The watched settings and fetch are in place before the load, so a read or request made on load is seen too.
      // Node's own module loader reads WATCH_REPORT_DEPENDENCIES on every import from Node 24: a read whose immediate
      // caller is the loader is Node's, not the library's, and is not counted. Any other caller is.
      const byLoader = () => /^\s*at .*\(?node:internal\/modules\//.test(new Error().stack?.split('\n')[3] ?? '');
      process.env = new Proxy({} as NodeJS.ProcessEnv, {
        get: (_t, prop) => {
          if (typeof prop === 'string' && !byLoader()) envReads.push(prop);
          return undefined;
        },
        has: (_t, prop) => {
          if (typeof prop === 'string' && !byLoader()) envReads.push(prop);
          return false;
        },
      });
      globalThis.fetch = ((input: string | URL | Request) => {
        requests.push(String(input));
        throw new Error('the invite library made a request');
      }) as typeof fetch;
      const lib = await import('./founder-enrolment.js');
      const out = lib.generateFounderInvites();
      const canonical = lib.canonicalInvite(out.codes[0]!);
      expect(lib.isCanonicalInvite(canonical)).toBe(true);
      expect(lib.groupInvite(canonical)).toBe(out.codes[0]);
      expect(lib.hashInvite(canonical)).toBe(out.hashes[0]);
      expect(lib.base32(new Uint8Array(lib.INVITE_BYTES))).toHaveLength(lib.INVITE_CANONICAL_LENGTH);
      expect(lib.matchInvite(out.codes[0]!, out.hashes)).toBe(out.hashes[0]);
      expect(lib.parseInviteHashes(out.hashes.join(','))).toEqual(out.hashes);
      expect(lib.parseInviteExpiry(new Date(Date.now() + 3_600_000).toISOString())).toBeInstanceOf(Date);
      expect(lib.founderEnrolmentConfig(out.hashes.join(','), out.expiresAt)?.hashes).toEqual(out.hashes);
      expect(lib.founderEnrolmentConfig(undefined, undefined)).toBeUndefined();
      const functions = Object.entries(lib)
        .filter(([, v]) => typeof v === 'function')
        .map(([k]) => k)
        .sort();
      expect(functions).toEqual([
        'base32',
        'canonicalInvite',
        'founderEnrolmentConfig',
        'generateFounderInvites',
        'groupInvite',
        'hashInvite',
        'isCanonicalInvite',
        'matchInvite',
        'parseInviteExpiry',
        'parseInviteHashes',
      ]);
    } finally {
      process.env = savedEnv;
      globalThis.fetch = savedFetch;
      for (const name of watched) vi.doUnmock(name);
      vi.resetModules();
    }
    expect(loaded).toEqual([]);
    expect(envReads).toEqual([]);
    expect(requests).toEqual([]);
  });
});

describe('matchInvite', () => {
  const out = generateFounderInvites();



  it('compares with timingSafeEqual over every configured hash, without an early exit', async () => {
    const compare = vi.fn<(a: NodeJS.ArrayBufferView, b: NodeJS.ArrayBufferView) => boolean>();
    vi.doMock('node:crypto', async (importOriginal) => {
      const real = await importOriginal<typeof import('node:crypto')>();
      compare.mockImplementation(real.timingSafeEqual);
      return { ...real, timingSafeEqual: compare };
    });
    vi.resetModules();
    try {
      const lib = await import('./founder-enrolment.js');
      const invites = lib.generateFounderInvites();
      const [first, second] = invites.hashes;
      for (const [code, expected] of [
        [invites.codes[0]!, first],
        [invites.codes[1]!, second],
        [generateFounderInvites().codes[0]!, null],
      ] as const) {
        compare.mockClear();
        expect(lib.matchInvite(code, invites.hashes)).toBe(expected);
        expect(compare).toHaveBeenCalledTimes(invites.hashes.length);
        expect(compare.mock.calls.map(([, b]) => Buffer.from(b as Uint8Array).toString('hex'))).toEqual([...invites.hashes]);
      }
      compare.mockImplementation(() => false);
      expect(lib.matchInvite(invites.codes[0]!, invites.hashes)).toBeNull();
    } finally {
      vi.doUnmock('node:crypto');
      vi.resetModules();
    }
  });

});

