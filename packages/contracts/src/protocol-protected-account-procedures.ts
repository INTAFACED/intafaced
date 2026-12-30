import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';

const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const seconds = z.number().int().positive();

/** How long the contract makes each thing wait, read from the contract itself. */
export const protectedAccountWaitsSchema = z.object({
  /** Raising a limit, paying above it, changing guardians or the heir. */
  slow: seconds,
  /** Between the guardians' word and the new key. */
  recovery: seconds,
  /** The shortest silence after which an heir may come forward. */
  silence: seconds,
  /** Between the heir's word and the account changing hands. */
  notice: seconds,
});

/**
 * One network a protected account can be made on. `ready` only when the code at the address is the code this build
 * knows. `unread` says the network's node gave no answer, `other_code` that something else stands there: make nothing
 * and send nothing in either case.
 */
export const protectedAccountPlaceSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('ready'), chainId: z.number().int().positive(), keeper: address, waits: protectedAccountWaitsSchema }),
  z.object({ state: z.enum(['unread', 'other_code']), chainId: z.number().int().positive() }),
]);
export type ProtectedAccountPlace = z.infer<typeof protectedAccountPlaceSchema>;

export const PROTOCOL_PROTECTED_ACCOUNT_WHERE = defineProcedure({
  service: 'svc-protocol',
  module: 'protocol',
  transport: 'trpc',
  access: { caller: 'scope', scope: 'protocol:read', module: 'protocol', plane: 'protocol', person: true },
  name: 'protocol.protectedAccount.where',
  kind: 'query',
  path: 'protectedAccount.where',
  refusals: {},
  input: NO_INPUT,
  /** Empty while it is switched off, which is what a blank setting means. */
  output: z.object({ places: z.array(protectedAccountPlaceSchema) }),
  samples: [{ verdict: 'accept' }],
});
