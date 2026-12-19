import { z } from 'zod';
import { createLedgerTransport } from '@intafaced/ledger-client';
import { createHttpRecipePoster, type PostRecipeCall } from '@intafaced/ledger-client/post-recipe';
import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import type { StaffHoldLedger, StaffHoldLedgerKey } from './desk.js';

const txByKeyWire = z.discriminatedUnion('found', [
  z.object({ found: z.literal(false) }),
  z.object({ found: z.literal(true), txId: z.string().min(1), module: z.string(), reason: z.string() }),
]);

export function createStaffHoldLedger(options: {
  ledgerUrl?: string;
  secret?: string;
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined;
}): StaffHoldLedger | undefined {
  const credentialed = Boolean(options.secret && options.secret.length >= 32) || options.s2s?.mode === 'keypair';
  if (!options.ledgerUrl || !credentialed) return undefined;
  const shared = {
    baseUrl: options.ledgerUrl,
    sign: serviceCallSigner({ service: 'svc-ops', audience: 'svc-ledger', legacySecret: options.secret ?? '', s2s: options.s2s }),
    fetch: (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => globalThis.fetch(input, init),
  };
  const writer = createHttpRecipePoster({ ...shared, timeoutMs: 15_000, retries: 0 });
  const read = createLedgerTransport({ ...shared, timeoutMs: 3_000, retries: 1, deadlineMs: 5_000 });
  return {
    postRecipe: (call: PostRecipeCall) => writer.postRecipe(call),
    findByKey: async (idempotencyKey: string): Promise<StaffHoldLedgerKey | null> => {
      const parsed = txByKeyWire.safeParse(await read<unknown>('/trpc/txByKey', { idempotencyKey }));
      if (!parsed.success) throw new Error('svc-ledger answered a key lookup malformed (/trpc/txByKey)');
      if (!parsed.data.found) return null;
      return { txId: parsed.data.txId, module: parsed.data.module, reason: parsed.data.reason };
    },
  };
}
