import { z } from 'zod';

export const envelopeSchema = z.object({
  id: z.string().guid(),
  subject: z.string(),
  version: z.number().int().min(1),
  occurredAt: z.string().datetime({ offset: true }),
  producer: z.string().min(1),
  idempotencyKey: z.string().min(1),
  traceparent: z.string().optional(),
  causationId: z.string().optional(),
  correlationId: z.string().optional(),
  payload: z.unknown(),
});

export type Envelope<T = unknown> = Omit<z.infer<typeof envelopeSchema>, 'payload'> & { payload: T };

export interface EnvelopeInit<T> {
  subject: string;
  version: number;
  producer: string;
  idempotencyKey: string;
  payload: T;
  occurredAt?: Date;
  traceparent?: string;
  causationId?: string;
  correlationId?: string;
}

export function createEnvelope<T>(init: EnvelopeInit<T>): Envelope<T> {
  return {
    id: crypto.randomUUID(),
    subject: init.subject,
    version: init.version,
    occurredAt: (init.occurredAt ?? new Date()).toISOString(),
    producer: init.producer,
    idempotencyKey: init.idempotencyKey,
    ...(init.traceparent ? { traceparent: init.traceparent } : {}),
    ...(init.causationId ? { causationId: init.causationId } : {}),
    ...(init.correlationId ? { correlationId: init.correlationId } : {}),
    payload: init.payload,
  };
}

export function encodeEnvelope(env: Envelope): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(env));
}

export function decodeEnvelope(bytes: Uint8Array): Envelope {
  const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
  const result = envelopeSchema.safeParse(parsed);
  if (!result.success) {
    throw new Error(`Malformed event envelope: ${result.error.issues.map((i) => i.path.join('.') + ' ' + i.message).join('; ')}`);
  }
  return result.data as Envelope;
}
