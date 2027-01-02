import { createHash } from 'node:crypto';
import { figureWays, marketColumns, splitVenueMarket } from '@intafaced/contracts/trade-venue-door';

/** A list of markets as our service answers it to a page: its rules at one address, what moves at the other. */
export function marketHalves<M extends Parameters<typeof splitVenueMarket>[0]>(list: { readonly value: readonly M[] }) {
  const halves = list.value.map((market) => splitVenueMarket(market));
  const value = marketColumns(halves.map((one) => one.rules));
  const rules = createHash('sha256').update(JSON.stringify(value)).digest('base64url');
  return {
    '/venue/market-rules': { ...list, value, version: rules },
    '/venue/market-figures': {
      ...list,
      value: marketColumns(halves.map((one) => figureWays(one.figures))),
      version: 'TEST.0',
      since: null,
      rules,
    },
  };
}

/** The answer to the one question both halves are asked in, or null for any other question. */
export function marketHalvesAnswer(url: string, list: Parameters<typeof marketHalves>[0]): object | null {
  const asked = new URL(url, 'https://here.test').searchParams.getAll('ask');
  const halves = new Map<string, object>(Object.entries(marketHalves(list)));
  const bodies = asked.map((part) => halves.get(new URL(part, 'https://here.test').pathname.replace('/api/v1', '')));
  return bodies.length === 0 || bodies.includes(undefined) ? null : { answers: bodies.map((body) => ({ status: 200, body })) };
}
