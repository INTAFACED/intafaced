import type { FastifyInstance } from 'fastify';
import { fieldOf } from '@intafaced/feature-kit';
import { Refusal } from './errors.js';

/** What anybody may see at an exchange. A question about somebody's account isn't among them. */
const MAY_ASK = new Set(['exchangeStatus', 'meta', 'allMids', 'candleSnapshot']);

/**
 * What the page asks the exchange itself, passed on to the practice exchange on this machine: prices, and to allow a trading key. Everything
 * else is refused here, above all the switches that its tests use. Orders and fee approvals go out through the service, as on a real network.
 */
export function practiceVenue(app: FastifyInstance, venue: string): void {
  const passOn = async (path: string, body: unknown): Promise<unknown> => {
    const res = await fetch(venue + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    }).catch(() => null);
    if (!res?.ok) throw new Refusal('venue.unavailable', 'The exchange does not answer right now. Try again in a moment.');
    return res.json();
  };
  const refused = () => new Refusal('request.invalid', 'This page asks for prices and for a trading key, and nothing else.');
  app.post('/practice/info', async (req) => {
    if (!MAY_ASK.has(String(fieldOf(req.body, 'type')))) throw refused();
    return passOn('/info', req.body);
  });
  app.post('/practice/exchange', async (req) => {
    if (fieldOf(fieldOf(req.body, 'action'), 'type') !== 'approveAgent') throw refused();
    return passOn('/exchange', req.body);
  });
}
