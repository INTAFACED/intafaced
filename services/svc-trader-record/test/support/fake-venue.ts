/* oxlint-disable typescript/no-explicit-any -- the exchange answers in open JSON, and a wrong answer is what these tests hand in */
import { createServer } from 'node:http';
import { answer, arbitrum, CLOSES, explorer, PLAIN, type Rules } from './answers.js';
import { DAY, type Account } from './trader.js';

/**
 * A stand-in for the venue, its explorer and Arbitrum, as a process of its own. It serves what the tests put in, in pages, and can forget
 * old trades, cut pages anywhere, answer late, refuse and answer nonsense.
 */
interface Moods extends Rules {
  /** Answer this many reads with an error first. */
  refuse: number;
  refuseWith: number;
  garbage: number;
  /** The history of staking is empty this many times. */
  noStakes: number;
  /** Milliseconds before each answer about this account. */
  late: number;
  /** After so many looks at this account its answers are held back. */
  looks: number;
}
/** `TRADER_RECORD_TEST_LATE=500`: every answer takes so many milliseconds, as on a computer that is busy with other things. */
const LATE = Number(process.env.TRADER_RECORD_TEST_LATE ?? 0);
const USUAL: Moods = { ...PLAIN, refuse: 0, refuseWith: 500, garbage: 0, noStakes: 0, late: LATE, looks: Infinity };
const accounts = new Map<string, { account: Account; moods: Moods }>();
const all = (): Account[] => [...accounts.values()].map(({ account }) => account);
let reads: string[] = [];
/** The same, with whom it was about. */
let asked: string[] = [];
/** Whose answers are held back, and those that wait until the test lets them go. Then they are of that moment. */
const holds = new Set<string>();
let held: (() => void)[] = [];
/** Whose questions are open while they are held back, and how many people that ever were at one time. */
const open = new Map<object, string>();
let most = 0;

/** One stored block, which is a valid way to write LZ4. */
function lz4(text: string): Buffer {
  const body = Buffer.from(text);
  const head = Buffer.from([0x04, 0x22, 0x4d, 0x18, 0x60, 0x40, 0x82, 0, 0, 0, 0]);
  head.writeUInt32LE((body.length | 0x80000000) >>> 0, 7);
  return Buffer.concat([head, body, Buffer.alloc(4)]);
}

/** The service keeps prices for an hour, so they must hold for accounts that come later. The tests trade inside these. */
const PRICES: Record<string, [string, string]> = {
  BTC: ['55000', '65000'],
  ETH: ['2800', '3300'],
  '@107': ['18', '23'],
  'xyz:TSLA': ['240', '265'],
  'xyz:GOLD': ['3900', '4100'],
  'unp:GOLD': ['99', '101'],
};
const candles = (coin: string): unknown[] => {
  const [l, h] = PRICES[coin]!;
  return [...Array(500)].map((_, i) => ({ t: (Math.floor(Date.now() / DAY) - 498 + i) * DAY, l, h, c: CLOSES[coin] }));
};

const server = createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', (chunk: Buffer) => chunks.push(chunk));
  req.on('end', () => {
    const send = (status: number, body: unknown): void =>
      void res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    const file = /^\/Mainnet\/builder_fills\/(0x[0-9a-f]{40}\/\d{8})\.csv\.lz4$/.exec(req.url ?? '');
    if (file) {
      const text = all()
        .map((account) => account.appFiles[file[1]!])
        .find((t) => t !== undefined);
      return void (text === undefined ? res.writeHead(403).end() : res.writeHead(200).end(lz4(text)));
    }
    if (req.url === '/control/reads') {
      send(200, reads);
      reads = [];
      return;
    }
    if (req.url === '/control/asked') {
      send(200, asked);
      asked = [];
      return;
    }
    if (req.url === '/control/held') return send(200, { questions: held.length, most });
    if (req.url === '/control/release') {
      const go = held;
      held = [];
      holds.clear();
      open.clear();
      most = 0;
      send(200, {});
      for (const give of go) give();
      return;
    }
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as any;
    if (req.url === '/control/account') {
      accounts.set(body.account.address, { account: body.account, moods: { ...USUAL, ...body.rules } });
      return send(200, {});
    }
    if (req.url === '/control/hold') {
      for (const address of body.addresses) holds.add(address);
      return send(200, {});
    }
    if (req.url === '/arbitrum') return send(200, arbitrum(body, all()));
    reads.push(body.type);
    const who = String(body.user).toLowerCase();
    asked.push(`${body.type} ${who}`);
    const give = (): void => {
      const entry = accounts.get(who);
      const moods = entry?.moods ?? USUAL;
      if (moods.refuse > 0) {
        moods.refuse--;
        return send(moods.refuseWith, 'no');
      }
      if (moods.garbage > 0) {
        moods.garbage--;
        return send(200, { surprise: true });
      }
      if (body.type === 'delegatorHistory' && moods.noStakes > 0) {
        moods.noStakes--;
        return send(200, []);
      }
      const reply =
        req.url === '/explorer'
          ? explorer(body, all())
          : body.type === 'candleSnapshot'
            ? candles(body.req.coin)
            : answer(body, entry?.account, moods, all());
      // The explorer is asked once in every look, near its end.
      if (body.type === 'userDetails' && --moods.looks <= 0) holds.add(who);
      setTimeout(() => send(reply === undefined ? 422 : 200, reply ?? 'unknown'), moods.late);
    };
    if (holds.has(who)) {
      held.push(give);
      open.set(res, who);
      most = Math.max(most, new Set(open.values()).size);
      // Whoever asks gives up after a while, and asks again.
      res.on('close', () => open.delete(res));
    } else give();
  });
});
server.listen(Number(process.argv[2]), '127.0.0.1', () => console.log('READY'));
