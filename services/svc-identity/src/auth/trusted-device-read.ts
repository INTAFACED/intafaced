import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { ServiceBodyBindMode, TrustedDeviceState } from '@intafaced/contracts';
import { TRUSTED_DEVICE_READ_PATH } from '@intafaced/contracts/identity';
import { serviceOfRequest, type IdentityS2s } from '../s2s-door.js';

const TRUSTED_DEVICE_READERS: ReadonlySet<string> = new Set(['svc-bank']);

const paramsSchema = z.object({ userId: z.string().guid(), deviceId: z.string().guid() }).strict();

export function registerTrustedDeviceReadRoute(
  app: FastifyInstance,
  opts: {
    read: (userId: string, deviceId: string) => Promise<TrustedDeviceState>;
    internalSecret: string | undefined;
    bodyBind?: ServiceBodyBindMode;
    s2s?: IdentityS2s;
  },
): void {
  app.get(TRUSTED_DEVICE_READ_PATH, async (req, reply) => {
    const { service } = serviceOfRequest(req, opts.internalSecret, opts.bodyBind, opts.s2s);
    if (service === null) {
      return reply.code(401).send({ error: 'service credentials required', code: 'identity.unauthenticated' });
    }
    if (!TRUSTED_DEVICE_READERS.has(service)) {
      return reply.code(403).send({ error: 'this service may not read trusted devices', code: 'identity.device_reader_refused' });
    }
    const parsed = paramsSchema.safeParse(req.params);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'invalid account or device id', code: 'identity.device_read_invalid' });
    }
    return opts.read(parsed.data.userId, parsed.data.deviceId);
  });
}
