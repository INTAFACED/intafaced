import { describe, expect, it, vi } from 'vitest';
import { buildKillCalldata, buildPullExactCalldata, ISSUER_SECRET_ENV, refuseIssuerSecrets } from './issuer-adapter.js';


describe('S-E3 CardIssuer on-chain adapter — no keys', () => {




  it('refuses issuer secret env keys', () => {
    expect(() => refuseIssuerSecrets({ ISSUER_PRIVATE_KEY: '0xabc' })).toThrow('card.issuer_key_forbidden');
    refuseIssuerSecrets({});
    expect(ISSUER_SECRET_ENV.length).toBeGreaterThan(0);
    for (const key of ISSUER_SECRET_ENV) {
      expect(() => refuseIssuerSecrets({ [key]: 'set' }), key).toThrow('card.issuer_key_forbidden');
    }
  });

  it('reads no process env at import or in any export, and builds the same calldata whatever the env holds', async () => {
    const before = [buildPullExactCalldata(7n), buildKillCalldata()];
    // Every read of process.env (a key, `in`, or a listing) while the module loads fresh and each export runs.
    const reads: string[] = [];
    const realEnv = process.env;
    // Node's own module loader reads WATCH_REPORT_DEPENDENCIES on every import from Node 24: a read whose immediate
    // caller is the loader is Node's, not the adapter's, and is not counted. Any other caller is.
    const read = (what: string) => {
      if (!/^\s*at .*\(?node:internal\/modules\//.test(new Error().stack?.split('\n')[3] ?? '')) reads.push(what);
    };
    process.env = new Proxy(realEnv, {
      get: (target, key, receiver) => (read(`get ${String(key)}`), Reflect.get(target, key, receiver)),
      has: (target, key) => (read(`has ${String(key)}`), Reflect.has(target, key)),
      ownKeys: (target) => (read('ownKeys'), Reflect.ownKeys(target)),
      getOwnPropertyDescriptor: (target, key) => (read(`descriptor ${String(key)}`), Reflect.getOwnPropertyDescriptor(target, key)),
    });
    for (const key of ISSUER_SECRET_ENV) realEnv[key] = '0x' + 'ab'.repeat(32);
    try {
      vi.resetModules();
      const adapter = await import('./issuer-adapter.js');
      // Each export, called: a new export has to be added here, so none goes unchecked.
      const calls: Record<string, () => unknown> = {
        ISSUER_SECRET_ENV: () => adapter.ISSUER_SECRET_ENV,
        refuseIssuerSecrets: () => adapter.refuseIssuerSecrets({}),
        buildPullExactCalldata: () => adapter.buildPullExactCalldata(7n),
        buildKillCalldata: () => adapter.buildKillCalldata(),
      };
      expect(Object.keys(adapter).sort()).toEqual(Object.keys(calls).sort());
      const answers = Object.fromEntries(Object.entries(calls).map(([name, call]) => [name, call()]));
      expect(reads).toEqual([]);
      expect([answers.buildPullExactCalldata, answers.buildKillCalldata]).toEqual(before);
    } finally {
      process.env = realEnv;
      for (const key of ISSUER_SECRET_ENV) delete realEnv[key];
    }
  });
});
