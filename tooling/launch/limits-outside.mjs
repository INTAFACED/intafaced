// The exchange of the limits rehearsal (limits.mjs): packages/pretend-venue, which speaks Hyperliquid's own protocol and holds to the limits its
// page names for one address, and in front of it the server that asks the real one at the launch (limits-connector.mjs). What the rehearsal
// itself wants to know or change goes through a door of its own, which weighs nothing.
import { spawn } from 'node:child_process';
import http from 'node:http';
import { CALM, PretendVenue } from '../../packages/pretend-venue/dist/index.js';

const [EXCHANGE, CONNECTOR, DOOR] = [7561, 7560, 7562];
/** An exchange that is well, one that is slow, and one that turns everybody away. In all three the limit counts. */
const WELL = { ...CALM, travelMs: [30, 90], isLimited: true };
const MIXES = {
  well: WELL,
  slow: { ...WELL, travelMs: [400, 1_500], slow: { often: 0.1, ms: [2_000, 6_000] } },
  refuses: { ...WELL, reads: { 429: 1 }, actions: { 429: 1 } },
};

/** So many trades before today, for somebody's history: two real ones, and older copies of them that made and cost nothing. */
function past(venue, user, many) {
  for (const size of ['0.001', '-0.001']) venue.byHand(user, { coin: 'BTC', size });
  const account = venue.world.account(user);
  const [opened, closed] = account.fills.slice(-2);
  const older = Array.from({ length: many }, (_, i) => {
    const one = i % 2 === 0 ? opened : closed;
    const time = one.time - (many - i) * 61_000;
    const row = {
      ...one.row,
      time,
      tid: venue.world.newTid(),
      oid: venue.world.newOid(),
      hash: venue.world.hash(),
      closedPnl: '0.0',
      fee: '0.0',
    };
    return { ...one, time, shownAt: time, row };
  });
  account.fills.unshift(...older);
}

export async function outside() {
  const venue = new PretendVenue({ marks: { BTC: '60000', ETH: '3000' }, mix: WELL });
  const url = await venue.listen(EXCHANGE);
  // Two orders under one name have to be seen here, not refused.
  venue.setRules({ sameCloid: 'accept' });

  let connector;
  const connect = () => {
    connector = spawn(process.execPath, ['tooling/launch/limits-connector.mjs', url, String(CONNECTOR)], { stdio: 'inherit' });
    connector.once('exit', () => setTimeout(connect, 500));
  };
  connect();
  process.on('exit', () => connector.kill());

  // The market moves a little all the time, never far enough for a stop.
  const from = { BTC: 60_000, ETH: 3_000 };
  setInterval(() => {
    const wave = Math.sin(Date.now() / 20_000) * 0.002;
    venue.marks(Object.fromEntries(Object.entries(from).map(([coin, price]) => [coin, (price * (1 + wave)).toFixed(1)])));
  }, 1_000);

  const asks = {
    '/test/deposit': ({ account, amount, past: many = 0 }) => {
      venue.deposit(account.owner, amount);
      if (many > 0) past(venue, account.owner, many);
      return {};
    },
    '/test/exchange': ({ is }) => (venue.setMix(MIXES[is]), {}),
    '/test/connector-dies': () => ({ killed: connector.kill('SIGKILL') }),
    /** What was asked since the last time this was read. */
    '/test/spent': () => {
      const answer = { ...Object.fromEntries(venue.spent), most: venue.limit.most, turnedAway: venue.stream.turnedAway };
      venue.spent.clear();
      venue.limit.most = venue.stream.turnedAway = 0;
      return answer;
    },
    /** Every order somebody ever had at the exchange. */
    '/test/orders': ({ owner }) =>
      venue.world
        .ordersOf(venue.world.account(owner))
        .map(({ oid, cloid, coin, status, reduceOnly }) => ({ oid, cloid, coin, status, reduceOnly })),
  };
  http
    .createServer(async (req, res) => {
      const body = Buffer.concat(await Array.fromAsync(req)).toString();
      const answer = (status, said) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(said));
      try {
        answer(200, asks[req.url](body ? JSON.parse(body) : {}));
      } catch (err) {
        answer(500, { error: err.message });
      }
    })
    .listen(DOOR, '0.0.0.0');

  for (let tries = 0; ; tries += 1) {
    const there = await fetch(`http://127.0.0.1:${CONNECTOR}/venue`).catch(() => null);
    if (there?.ok) return;
    if (tries > 100) throw new Error('the server in front of the exchange did not start');
    await new Promise((go) => setTimeout(go, 200));
  }
}
