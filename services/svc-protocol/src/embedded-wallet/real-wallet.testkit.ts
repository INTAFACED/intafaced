/**
 * What our service does for the wallets we made, for the random stories: its own router and everything behind it, with a store in memory. Only the node, the
 * clock, whoever knows of a pause and whoever knows of a sign-in come from the story.
 */
import { SCOPES, type Principal } from '@intafaced/auth';
import { PROTOCOL_EMBEDDED_WALLET_REFUSALS } from '@intafaced/contracts/protocol-embedded-wallet';
import { getAddress, isHex, type Address } from 'viem';
import { z } from 'zod';
import { isUrgent } from '../keeper/sends.js';
import type { EmbeddedWalletRow } from './embedded.js';
import { createEmbeddedWalletRouter } from './router.js';
import { MemorySendStore } from './sends.js';
import { whilePaused, type MayLeave } from './while-paused.js';

export interface RealWallets {
  readonly people: readonly { readonly user: string; readonly address: string; readonly test: boolean }[];
  readonly chainId: number;
  readonly node: (method: string, params: unknown[]) => Promise<unknown>;
  readonly now: () => number;
  readonly pauses: Parameters<typeof whilePaused>[0]['pauses'];
  readonly signIns: Parameters<typeof whilePaused>[0]['signIns'];
  readonly keeper?: Address;
  readonly keptBack?: Parameters<typeof whilePaused>[0]['keptBack'];
  /** What svc-money lets go. Left out: everything. */
  readonly pays?: Parameters<typeof whilePaused>[0]['pays'];
  /** Whether a call takes nothing out of protected money. Left out: only a stop and a sign of life do. */
  readonly tightens?: Parameters<typeof whilePaused>[0]['tightens'];
  readonly isOwnKey?: (userId: string, chainId: number, key: Address) => Promise<boolean>;
  /** A mistake that the judge has to see. */
  readonly plant?: (stays: MayLeave) => MayLeave;
}
export type Answered =
  | { readonly ok: true; readonly data: unknown }
  | { readonly ok: false; readonly reason: string; readonly message: string; readonly code?: string; readonly sent?: false };

const asks = z.object({ method: z.string(), params: z.array(z.unknown()) });
const KNOWN: readonly string[] = PROTOCOL_EMBEDDED_WALLET_REFUSALS;

export function realWallets(of: RealWallets) {
  const rows = new Map(
    of.people.map(({ user, address, test }): [string, EmbeddedWalletRow] => [
      user,
      {
        userId: user,
        idempotencyKey: `wallet:embedded:${user}`,
        provider: test ? 'test' : 'turnkey',
        providerWalletId: `${user}/wallet`,
        address: getAddress(address),
        test,
        createdAt: new Date(0),
      },
    ]),
  );
  const sends = new MemorySendStore(of.now);
  const stays = whilePaused({
    pauses: of.pauses,
    signIns: of.signIns,
    now: of.now,
    isDollars: () => false,
    keeperOn: () => of.keeper,
    tightens: async (call) => (isHex(call.data) && isUrgent(call.data)) || ((await of.tightens?.(call)) ?? false),
    keptBack: of.keptBack ?? (async () => null),
    pays: of.pays ?? (async () => null),
  });
  const staysHere = of.plant?.(stays) ?? stays;
  let asked = 0;
  const router = createEmbeddedWalletRouter({
    store: {
      find: async (user) => rows.get(user) ?? null,
      insert: async () => Promise.reject(new Error('nobody makes a wallet here')),
      markBackedUp: async () => null,
      paidFor: async () => rows.size,
    },
    setting: () => ({ kind: 'unset' }),
    now: () => new Date(of.now()),
    paidCeiling: () => 1_000_000,
    nodes: () => ({ kind: 'set', urls: new Map([[of.chainId, 'http://node.story']]) }),
    nodePost: async (_url, body) => {
      const { method, params } = asks.parse(JSON.parse(body));
      try {
        return { jsonrpc: '2.0', id: 1, result: (await of.node(method, params)) ?? null };
      } catch (error) {
        // What the node itself says, and not whoever waited for it.
        if (error instanceof Error && 'isAnswer' in error)
          return { jsonrpc: '2.0', id: 1, error: { code: -32000, message: error.message } };
        throw error;
      }
    },
    sends,
    keeperOn: () => of.keeper ?? null,
    ...(of.isOwnKey ? { isOwnKey: of.isOwnKey } : {}),
    staysHere,
  });
  /** One request of somebody who is signed in. The answer as the app's own client of our service reads it. */
  const ask = async (
    who: { user: string; sid: string },
    what: 'maySign' | 'handedIn' | 'open' | 'close' | 'send' | 'again',
    input: unknown,
  ) => {
    const principal: Principal = {
      sub: who.user,
      userId: who.user,
      sid: who.sid,
      scopes: [...SCOPES],
      tier: 'full',
      mfa: true,
      expiresAt: new Date('2099-01-01T00:00:00Z'),
    };
    const caller = router.createCaller({ principal, service: null, region: 'DE', requestId: `story ${(asked += 1)}` });
    try {
      const data = await Reflect.get(caller, what)(JSON.parse(JSON.stringify(input)));
      return { ok: true, data: JSON.parse(JSON.stringify(data)) } satisfies Answered;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'it broke';
      const code = KNOWN.find((one) => message.startsWith(`${one}:`));
      return {
        ok: false,
        reason: code ? 'error' : what === 'handedIn' ? 'unreachable' : 'uncertain',
        message,
        ...(code ? { code } : {}),
      } satisfies Answered;
    }
  };
  return { ask, staysHere, sends };
}
