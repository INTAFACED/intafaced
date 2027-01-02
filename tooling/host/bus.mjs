// Who may say what on the message bus of a real server. Each service signs in there as itself, says only what its own part of the app
// says, and hears only the parts it needs. Anybody else on the network between our containers gets no answer.

/** `says`: the part whose news it tells. `hears`: whose news it waits for. Parts are the modules of packages/events/src/catalog.ts. */
export const ON_THE_BUS = {
  'svc-ledger': { says: 'ledger', hears: [] },
  'svc-bank': { says: 'bank', hears: [] },
  'svc-identity': { says: 'identity', hears: ['identity', 'trade'] },
  'svc-trade': { says: 'trade', hears: ['identity'] },
  'svc-ws': { says: null, hears: ['trade', 'matching'] },
  'svc-notify': {
    says: null,
    hears: ['bank', 'core-ops', 'follow', 'identity', 'ledger', 'money', 'pay', 'protocol', 'support', 'trade'],
  },
  'svc-support': { says: 'support', hears: [] },
  'svc-ops': { says: 'core-ops', hears: ['ledger'] },
  'svc-protocol': { says: 'protocol', hears: [] },
  'svc-follow': { says: 'follow', hears: [] },
  'svc-money': { says: 'money', hears: [] },
  'svc-get-paid': { says: 'money', hears: [] },
};
/** Makes the streams before anybody starts (tooling/infra/ensure-streams.mjs), and can neither tell nor hear anything. */
export const MAKES_STREAMS = 'nats-streams';

export const keyName = (service) => `BUS_${service.replace(/-/g, '_').toUpperCase()}_KEY`;

const streamOf = (part, prefix) => `${prefix}_${part.replace(/-/g, '_').toUpperCase()}`;
function mayAsk({ says, hears }, prefix) {
  const asks = ['$JS.API.INFO'];
  if (says !== null) {
    asks.push(`intafaced.${says}.>`);
    for (const what of ['CREATE', 'UPDATE', 'INFO']) asks.push(`$JS.API.STREAM.${what}.${streamOf(says, prefix)}`);
  }
  for (const stream of hears.map((part) => streamOf(part, prefix)))
    asks.push(
      `$JS.API.STREAM.INFO.${stream}`,
      `$JS.API.CONSUMER.CREATE.${stream}.>`,
      `$JS.API.CONSUMER.DURABLE.CREATE.${stream}.>`,
      `$JS.API.CONSUMER.INFO.${stream}.*`,
      `$JS.API.CONSUMER.MSG.NEXT.${stream}.*`,
      `$JS.ACK.${stream}.>`,
    );
  return [...new Set(asks)];
}

/** The bus's own settings file. `keyOf` gives the key of a service. Answers to one service are addressed to it, and no other can read them. */
export function busFile(keyOf, prefix = 'INTAFACED') {
  const users = [
    ...Object.entries(ON_THE_BUS).map(([user, rights]) => [user, mayAsk(rights, prefix)]),
    [MAKES_STREAMS, ['$JS.API.INFO', ...['CREATE', 'UPDATE', 'INFO'].map((what) => `$JS.API.STREAM.${what}.*`)]],
  ].map(([user, publish]) => ({ user, password: keyOf(user), permissions: { publish, subscribe: [`_INBOX.${user}.>`] } }));
  return `${JSON.stringify(
    { server_name: 'intafaced-nats', http_port: 8222, jetstream: { store_dir: '/data' }, authorization: { users } },
    null,
    2,
  )}\n`;
}
