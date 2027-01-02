import { createServer, type IncomingMessage } from 'node:http';
import { HOUR_MS } from '@intafaced/follow-sum';
import { BAR_MS, type BarName } from '../src/tape.js';
import { RATE, UNTIL, type Past } from './traders.js';

const read = async (req: IncomingMessage): Promise<Record<string, unknown>> => {
  let text = '';
  for await (const chunk of req) text += String(chunk);
  return JSON.parse(text);
};

const NOBODY = {
  knownFromMs: null,
  role: 'never used',
  others: 0,
  fills: [],
  open: [],
  openAtMs: UNTIL,
  funding: [],
  worth: [],
  moves: [],
};

/** What packages/venue-practice/src/trader-past.ts answers, from made-up pasts. */
export async function pretendExchange(pasts: ReadonlyMap<string, Past>) {
  const asked: string[] = [];
  let held: string | null = null;
  let shut: string | null = null;
  let wrong: string | null = null;
  let isAway = false;
  /** Up to when each question about an account asked. */
  const upTo: number[] = [];
  /** Whoever asked for a page and went before it came. */
  let left = 0;
  let gate: Promise<void> = Promise.resolve();
  let open: () => void = () => undefined;
  const server = createServer((req, res) => {
    void (async () => {
      const body = await read(req);
      const name = (req.url ?? '').split('/').at(-1) ?? '';
      const coins = new Map([...pasts.values()].flatMap((past) => past.markets.map((one) => [one.coin, { one, past }] as const)));
      asked.push(
        name === 'account'
          ? `account ${String(body.address)}`
          : name === 'bars'
            ? `bars ${String(body.coin)} ${String(body.interval)}`
            : name === 'rates'
              ? `rates ${String(body.coin)}`
              : name,
      );
      if (name === 'account') upTo.push(Number(body.endMs));
      if (isAway) return void req.socket.destroy();
      res.once('close', () => (left += res.writableFinished ? 0 : 1));
      if (shut !== null && (name === shut || shut === `${name} ${String(body.address)}`)) return void res.writeHead(503).end('{}');
      if (wrong !== null && name === wrong) return void res.writeHead(400).end('{}');
      if (name === 'bars' || name === held) await gate;
      const answer =
        name === 'account'
          ? {
              ...(pasts.get(String(body.address))?.reading ?? NOBODY),
              ...(body.funding === 'later' ? { funding: [] } : {}),
            }
          : name === 'funding'
            ? (pasts
                .get(String(body.address))
                ?.reading.funding?.filter(({ atMs }) => atMs >= Number(body.startMs) && atMs <= Number(body.endMs)) ?? null)
            : name === 'rates'
              ? Array.from({ length: Math.floor((Number(body.endMs) - Number(body.startMs)) / HOUR_MS) + 1 }, (_, n) => ({
                  coin: String(body.coin),
                  atMs: Number(body.startMs) + n * HOUR_MS + 40,
                  rate: RATE,
                }))
              : name === 'markets'
                ? (Array.isArray(body.coins) ? body.coins : []).flatMap((coin) => coins.get(String(coin))?.one ?? [])
                : (coins.get(String(body.coin))?.past.bars(String(body.coin), {
                    barMs: BAR_MS[String(body.interval) as BarName],
                    startMs: Number(body.startMs),
                    endMs: Number(body.endMs),
                  }) ?? []);
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(answer));
    })();
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const at = server.address();
  if (at === null || typeof at === 'string') throw new Error('no port');
  return {
    url: `http://127.0.0.1:${at.port}`,
    asked,
    /** Past prices, and what `also` names, are answered only after `letGo`. */
    hold: (also: string | null = null) => {
      held = also;
      gate = new Promise((done) => (open = done));
    },
    letGo: () => open(),
    left: () => left,
    /** One kind of question, or `account 0x…` of one trader only. */
    refuse: (name: string | null) => {
      shut = name;
    },
    upTo,
    /** The program that reads starts again: whoever asks meanwhile is cut off. */
    away: (is: boolean) => {
      isAway = is;
    },
    /** The exchange has no such thing. */
    tellsNo: (name: string) => {
      wrong = name;
    },
    close: () =>
      new Promise<void>((done) => {
        server.close(() => done());
        server.closeAllConnections();
      }),
  };
}
