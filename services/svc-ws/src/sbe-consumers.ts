import type { FastifyInstance } from 'fastify';
import type { ServiceAuthMode, ServiceVerifier } from '@intafaced/contracts';
import { verifyServiceRequest } from '@intafaced/contracts/service-auth-http';
import { WS_SBE_CONSUMERS } from '@intafaced/contracts/ws-procedures';

export interface SbeConsumerRow {
  readonly id: string;
  readonly marketId: string;
  readonly connectedAt: string;
  readonly framesSent: number;
  readonly lastSequence: string | null;
}

export interface SbeConsumerHandle {
  readonly id: string;
  sent(sequence: string): void;
  remove(): void;
}

export class SbeConsumers {
  private next = 0;
  private readonly rows = new Map<string, { marketId: string; connectedAt: string; framesSent: number; lastSequence: string | null }>();

  constructor(private readonly now: () => Date = () => new Date()) {}

  add(marketId: string): SbeConsumerHandle {
    this.next += 1;
    const id = `sbe-${this.next}`;
    const row = { marketId, connectedAt: this.now().toISOString(), framesSent: 0, lastSequence: null as string | null };
    this.rows.set(id, row);
    return {
      id,
      sent: (sequence) => {
        row.framesSent += 1;
        row.lastSequence = sequence;
      },
      remove: () => {
        this.rows.delete(id);
      },
    };
  }

  list(): SbeConsumerRow[] {
    return [...this.rows.entries()].map(([id, r]) => ({ id, ...r }));
  }
}

const SBE_STATUS_SECRET_ENV = 'WS_STATUS_READ_SECRET';
const [CALLER] = WS_SBE_CONSUMERS.access.callers;

export function registerSbeStatusDoor(
  app: FastifyInstance,
  options: {
    readonly consumers: SbeConsumers;
    readonly secret: string | undefined;
    readonly verifier?: ServiceVerifier | undefined;
    readonly mode?: ServiceAuthMode | undefined;
    readonly codecLinked: () => boolean;
    readonly now?: () => Date;
  },
): void {
  const now = options.now ?? (() => new Date());
  app.get(WS_SBE_CONSUMERS.path, async (req, reply) => {
    const secret = options.secret;
    const keyOnly = options.verifier !== undefined && options.mode === 'keypair';
    if (!secret && !keyOnly) {
      return reply.code(503).send({
        ok: false,
        error: {
          code: 'ws_status_unconfigured',
          message: `${SBE_STATUS_SECRET_ENV} is blank; svc-ws does not list its consumers to an unsigned caller`,
        },
      });
    }
    const auth = verifyServiceRequest(
      { method: req.method, url: req.url, headers: req.headers, body: '' },
      { verifier: options.verifier, legacySecret: secret, mode: options.mode, bodyBindMode: 'require' },
    );
    if (!auth.service) {
      return reply
        .code(401)
        .send({ ok: false, error: { code: 'unauthenticated', message: `service credentials required (${auth.rejected})` } });
    }
    if (auth.service !== CALLER) {
      return reply.code(403).send({ ok: false, error: { code: 'forbidden', message: 'the SBE consumer list is read by svc-edge only' } });
    }
    return reply.send(
      WS_SBE_CONSUMERS.output.parse({
        service: 'svc-ws',
        codecLinked: options.codecLinked(),
        consumers: options.consumers.list(),
        asOf: now().toISOString(),
      }),
    );
  });
}
