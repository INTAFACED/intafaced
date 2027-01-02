import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ServiceAuthMode, ServiceVerifier } from '@intafaced/contracts';
import { rawBodyOf, retainRawBody } from '@intafaced/contracts/raw-body';
import { verifyServiceHeaders } from '@intafaced/contracts/service-auth';
import { verifyServiceRequest } from '@intafaced/contracts/service-auth-http';
import type { FreezeDeps } from './while-frozen.js';

/** What opens a door that only reads. `readSecret`: a word for that one door, for whoever gets no other. */
export interface ReadDoor {
  readonly secret: string | undefined;
  readonly readSecret: string | undefined;
  readonly s2s?: { readonly verifier: ServiceVerifier; readonly mode: ServiceAuthMode } | undefined;
}
interface Options extends ReadDoor {
  readonly chainId: number;
  readonly peopleOf: FreezeDeps['peopleOf'];
  /** Whether the app made this wallet, for whoever asks with `?made=1`. */
  readonly isMade: (wallet: string) => Promise<boolean>;
}

export function readDoorCaller(req: FastifyRequest, deps: ReadDoor): string | null {
  const { verifier, mode } = deps.s2s ?? {};
  const auth = verifyServiceRequest(req, { verifier, mode, legacySecret: deps.secret, bodyBindMode: 'require' });
  if (auth.service || !deps.readSecret || mode === 'keypair' || Object.keys(req.headers).some((h) => h.startsWith('x-intafaced-s2s-')))
    return auth.service;
  return verifyServiceHeaders(req.headers, deps.readSecret, { rawBody: rawBodyOf(req), mode: 'require' }).service;
}

/** Get paid needs the people to ask about a freeze. The answer is never public or cached. */
export function registerWalletOwners(app: FastifyInstance, deps: Options): void {
  void app.register(async (scope) => {
    retainRawBody(scope);
    scope.get<{ Params: { address: string }; Querystring: { made?: string } }>('/internal/wallet-owners/:address', async (req, reply) => {
      reply.header('cache-control', 'no-store');
      const service = readDoorCaller(req, deps);
      if (!service) return reply.code(401).send({ code: 'protocol.unauthenticated' });
      if (service !== 'svc-get-paid') return reply.code(403).send({ code: 'protocol.wallet_owner_forbidden' });
      const wallet = req.params.address.toLowerCase();
      if (!/^0x[0-9a-f]{40}$/.test(wallet)) return reply.code(400).send({ code: 'protocol.invalid_address' });
      const owners = await deps.peopleOf({ chainId: deps.chainId, signer: `0x${wallet.slice(2)}`, account: null });
      return req.query.made === '1' ? { wallet, owners, made: await deps.isMade(wallet) } : { wallet, owners };
    });
  });
}
