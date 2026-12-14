import type { PlaceOrderInput } from './trade-service.js';

const CARRIED = Symbol.for('intafaced.trade.placementBody');

type Carrier = { [CARRIED]?: Readonly<Record<string, unknown>> };

export function carryPlacementBody<T extends PlaceOrderInput>(input: T, body: unknown): T {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return input;
  return { ...input, [CARRIED]: Object.freeze({ ...(body as Record<string, unknown>) }) };
}

export function carriedPlacementBody(input: PlaceOrderInput): Readonly<Record<string, unknown>> | null {
  return (input as Carrier)[CARRIED] ?? null;
}

export function withoutCarriedBody<T extends PlaceOrderInput>(input: T): T {
  if ((input as Carrier)[CARRIED] === undefined) return input;
  const { [CARRIED]: _body, ...rest } = input as T & Carrier;
  return rest as unknown as T;
}

export function schemaBodyOf(body: unknown): unknown {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return body;
  const rec = body as Record<string, unknown>;
  if (rec.reduceOnly !== true) return body;
  const { reduceOnly: _carried, ...rest } = rec;
  return rest;
}
