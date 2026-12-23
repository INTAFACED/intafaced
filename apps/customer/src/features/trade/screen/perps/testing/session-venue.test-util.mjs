import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

const AT = new Date(DEMO_NOW).toISOString();
const STATUS = demoAnswer('http://demo/api/v1/venue/status', 'GET', null, { signedIn: true, now: DEMO_NOW }).json;
const taken = (order = null) => ({ definite: true, accepted: true, venueRef: null, order, asOf: AT });
const filled = ({ symbol, side, amount, price, reduceOnly }, n) => ({
  venueOrderId: String(n),
  venueClientOrderId: null,
  symbol,
  side,
  type: 'market',
  timeInForce: 'IOC',
  price,
  amount,
  filled: amount,
  remaining: '0',
  averagePrice: price,
  status: 'filled',
  locked: '0',
  lockedAsset: 'USDC-PERP',
  reduceOnly,
  trigger: null,
  cancelReason: null,
  origin: 'user',
  originRef: null,
  label: null,
});

export const sessionWorld = () => ({
  agent: null,
  live: false,
  validUntil: null,
  intents: [],
  sent: [],
  lost: 1,
  reversed: null,
  holder: null,
});

export async function routeSessionVenue(page, world = sessionWorld(), settings = {}) {
  const prepared = (actionKey, signer, intent) => ({
    actionKey,
    reused: false,
    signed: false,
    lastOutcome: null,
    prepared: {
      venueId: STATUS.venue.id,
      signer,
      nonce: '1',
      venueClientOrderId: null,
      typedData: {
        domain: { name: 'TEST venue', version: '1', chainId: STATUS.chainId },
        types: { Action: [{ name: 'action', type: 'string' }] },
        primaryType: 'Action',
        message: { action: intent },
      },
      digest: `0x${'cd'.repeat(32)}`,
    },
  });
  const answer = (path, reply) =>
    page.route(new RegExp(`/api/v1/venue/${path}(\\?|$)`), (route) => {
      const json = reply(route.request());
      return json ? route.fulfill({ json }) : route.fallback();
    });
  await answer('status', () => ({ ...STATUS, tradesSignedBy: 'session_key', reversesTogether: true, ...settings }));
  await answer('session', (request) => ({
    venueId: STATUS.venue.id,
    owner: new URL(request.url()).searchParams.get('owner'),
    asOf: AT,
    current: world.live
      ? {
          sessionId: 'TEST.1',
          actionKey: 'TEST-session',
          agentAddress: world.agent,
          validUntil: world.validUntil,
          state: 'live',
          replacedBy: null,
          refusal: null,
        }
      : null,
  }));
  await answer('session/start', (request) => {
    const { owner, agentAddress } = request.postDataJSON();
    world.agent = agentAddress;
    return { ...prepared('TEST-session', { role: 'owner', address: owner }, 'TEST-session'), sessionId: 'TEST.1' };
  });
  // As our service does it: an order holds its market once it is ready, and one that is given up gives it back.
  await page.route(/\/venueAction\.release$/, (route) => {
    if (world.holder === route.request().postDataJSON().actionKey) world.holder = null;
    return route.fulfill({ json: { result: { data: { state: 'free' } } } });
  });
  await answer('prepare', (request) => {
    const { intent, signer } = request.postDataJSON();
    world.intents.push(intent);
    const key = intent.clientOrderKey ?? intent.actionKey;
    if (intent.kind.startsWith('place_order')) world.holder = key;
    const before = world.sent.find((one) => one.actionKey === key);
    const first = prepared(key, signer, key);
    return before ? { ...first, reused: true, signed: true, lastOutcome: { definite: false, reason: 'timeout' } } : first;
  });
  await page.route(/\/api\/v1\/venue\/prepare$/, (route) => {
    const { intent } = route.request().postDataJSON();
    if (!world.holder || !intent.kind.startsWith('place_order')) return route.fallback();
    const message = 'another order on BTC-PERP is still waiting for its answer. Nothing was sent';
    return route.fulfill({ status: 409, json: { code: 'trade.venue_market_busy', message } });
  });
  await answer('submit', (request) => {
    const { actionKey, signature } = request.postDataJSON();
    if (actionKey === 'TEST-session') {
      world.live = true;
      return { actionKey, outcome: taken(), readBack: null };
    }
    world.sent.push({ actionKey, signature });
    world.holder = null;
    if (world.lost-- > 0) return { actionKey, outcome: { definite: false, reason: 'timeout' }, readBack: null };
    const intent = world.intents.at(-1);
    if (intent.kind !== 'place_orders') return { actionKey, outcome: taken(filled(intent, 1)), readBack: null };
    world.reversed = intent.orders[1].amount;
    return { actionKey, outcome: { ...taken(), legs: intent.orders.map((one, n) => taken(filled(one, n))) }, readBack: null };
  });
  await page.route(/\/api\/v1\/venue\/positions(\?|$)/, async (route) => {
    if (!world.reversed) return route.fallback();
    const position = {
      symbol: 'BTC-PERP',
      side: 'short',
      size: world.reversed,
      entryPrice: '59990',
      markPrice: '59990',
      unrealisedPnl: '0',
      marginMode: 'cross',
      margin: '1469.76',
      leverageBps: 100_000,
      liquidationPrice: { known: true, value: '65400' },
      maintenanceMargin: { known: true, value: '10' },
    };
    return route.fulfill({ json: { venueId: STATUS.venue.id, asOf: AT, reportedAt: AT, test: true, value: [position] } });
  });
  return world;
}
