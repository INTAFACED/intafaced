import { describe, expect, it } from 'vitest';
import { defaultChainFor } from './posture.js';
import { MemoryBroadcastStore } from './broadcast-store.js';

/**
 * RAILS THAT ARE HONEST ABOUT NOT BEING REAL.
 *
 * WHAT WAS WRONG. `index.ts` wired `new MemoryChain()` unconditionally and
 * registered `card-sandbox` beside it. Both declare `payout`. Nothing anywhere
 * distinguished a rail with a counterparty from a rail with a `Map`, so on any
 * deployment a user could call `withdrawal.create` with `railId: 'crypto-native'`
 * and be told `sent` against a transaction hash this process made up.
 *
 * WHAT EACH TEST HERE IS FOR. Every one of them fails if the platform regains
 * the ability to tell somebody their money moved when it did not. That is the
 * only bug in this service with no recovery path: it is not detectable from
 * inside the books, because a fabricated settlement satisfies double entry
 * exactly as well as a real one, and the user has been believing it the whole
 * time.
 */





// ══ THE DECLARATION ═════════════════════════════════════════════════════════


// ══ THE CHAIN THAT REFUSES ══════════════════════════════════════════════════


// ══ THE BOOT GATE ═══════════════════════════════════════════════════════════


// ══ THE RUNTIME GATE ════════════════════════════════════════════════════════


// ══ WHAT AN OPERATOR IS TOLD ════════════════════════════════════════════════


// ══ THE PRODUCTION WIRING ═══════════════════════════════════════════════════


describe('a watch-only live chain when the custody layer is off', () => {
  it('prod with a chain node and custody off builds a live chain for payments to a business’s own wallet', async () => {
    const build = () =>
      defaultChainFor(
        {
          APP_ENV: 'prod',
          LEDGER_CUSTODY_LAYER: 'off',
          PAY_CRYPTO_RPC_URL: 'https://rpc.example',
          PAY_CRYPTO_CHAIN_ID: '8453',
          PAY_CRYPTO_ASSETS: 'ETH:native',
          PAY_MIN_CONFIRMATIONS: '12',
        },
        new MemoryBroadcastStore(),
      );
    // No signer and no deposit source: building it must not refuse with pay.signer_unset.
    expect(build).not.toThrow();
    const chain = build();
    expect(chain.posture).toBe('live');
    await expect(chain.watchAddress('pay-1', 'ETH', '0x00000000000000000000000000000000000000aa')).resolves.toBeTruthy();
    // Nothing here may hand out an address of ours while custody is off.
    await expect(chain.acceptanceAddress('deposit-user:u1', 'ETH')).rejects.toThrow('pay.deposit_source_unset');
  });
});


// ══ THE PUBLIC INBOUND GATE ═════════════════════════════════════════════════
//
// `assertRailMayMoveValue` deliberately lets a SANDBOX authorize and capture
// through, and `rail-adapter.ts` argues for that: a sandbox capture leaves the
// PLATFORM short, reconciliation against the rail boundary is the figure that
// exists to catch it, and nobody has been told their own money left.
//
// THAT ARGUMENT ASSUMES THE PAYER IS THE MERCHANT'S OWN INTEGRATION. On a hosted
// checkout the payer is an anonymous third party shown "paid" by a page carrying
// our name, and the merchant is credited clearing they can settle and then
// withdraw — so a fabricated inbound becomes a real outbound one hop later.
// Every test below fails if the public surface loses the stricter gate.



