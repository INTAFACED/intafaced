import type { FastifyInstance } from 'fastify';
import { retainRawBody } from '@intafaced/contracts/raw-body';
import {
  VENUE_CONNECTION_EXPIRED,
  VENUE_CONNECTION_NONE,
  VenueConnectionRefusedError,
  WALLET_SANCTIONED,
  type VenueConnectionRefusalCode,
} from '../venue-wallet/connection.js';
import { readDoorCaller, type ReadDoor } from './wallet-owners.js';

interface Options extends ReadDoor {
  /** Under which connection the wallet is theirs, while that is live and it stands on no list. Null: the one we made for them. Otherwise it refuses. */
  readonly since: (input: { userId: string; address: string }) => Promise<Date | null>;
}

/** The only refusals that are about this wallet. A list or a setting that is missing says nothing about it. */
const CLEAR: ReadonlySet<VenueConnectionRefusalCode> = new Set([VENUE_CONNECTION_NONE, VENUE_CONNECTION_EXPIRED, WALLET_SANCTIONED]);
const USER = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** svc-personal-pay asks right before a payment leaves a wallet that somebody brought: is it still theirs, connected and allowed? Never public or cached. */
export function registerWalletStands(app: FastifyInstance, deps: Options): void {
  void app.register(async (scope) => {
    retainRawBody(scope);
    scope.get<{ Params: { user: string; address: string } }>('/internal/wallet-stands/:user/:address', async (req, reply) => {
      reply.header('cache-control', 'no-store');
      const service = readDoorCaller(req, deps);
      if (!service) return reply.code(401).send({ code: 'protocol.unauthenticated' });
      if (service !== 'svc-personal-pay') return reply.code(403).send({ code: 'protocol.wallet_stands_forbidden' });
      const [userId, wallet] = [req.params.user.toLowerCase(), req.params.address.toLowerCase()];
      if (!USER.test(userId) || !/^0x[0-9a-f]{40}$/.test(wallet)) return reply.code(400).send({ code: 'protocol.invalid_address' });
      try {
        const since = await deps.since({ userId, address: wallet });
        return { userId, wallet, stands: true, since: since?.toISOString() ?? null };
      } catch (err) {
        if (!(err instanceof VenueConnectionRefusedError)) throw err;
        if (CLEAR.has(err.code)) return { userId, wallet, stands: false, since: null };
        return reply.code(503).send({ code: err.code });
      }
    });
  });
}
