// Who may say what on the message bus of a real server. Each service signs in there as itself, says only what its own part of the app
// says, and hears only the parts it needs. Anybody else on the network between our containers gets no answer.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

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

/**
 * Under which names a service listens. The bus counts for each name what was heard, so whoever listens under another one's takes its news away.
 * All of them begin with the service's own (`notify-fill-settled`), and its code is the list.
 */
export function namesOf(service, root = fileURLToPath(new URL('../..', import.meta.url))) {
  const dir = join(root, 'services', service, 'src');
  const own = new RegExp(`'(${service.replace(/^svc-/, '')}-[a-z0-9-]+)'`, 'g');
  const files = readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.ts') && !/\btest/.test(file));
  return [...new Set(files.flatMap((file) => [...readFileSync(join(dir, file), 'utf8').matchAll(own)].map(([, name]) => name)))].sort();
}

const streamOf = (part, prefix) => `${prefix}_${part.replace(/-/g, '_').toUpperCase()}`;
function mayAsk(service, { says, hears }, prefix) {
  const asks = ['$JS.API.INFO'];
  if (says !== null) {
    asks.push(`intafaced.${says}.>`);
    for (const what of ['CREATE', 'UPDATE', 'INFO']) asks.push(`$JS.API.STREAM.${what}.${streamOf(says, prefix)}`);
  }
  const names = hears.length > 0 ? namesOf(service) : [];
  for (const stream of hears.map((part) => streamOf(part, prefix))) {
    asks.push(`$JS.API.STREAM.INFO.${stream}`);
    for (const at of names.map((name) => `${stream}.${name}`))
      asks.push(
        `$JS.API.CONSUMER.CREATE.${at}`,
        `$JS.API.CONSUMER.CREATE.${at}.>`,
        `$JS.API.CONSUMER.INFO.${at}`,
        `$JS.API.CONSUMER.MSG.NEXT.${at}`,
        `$JS.ACK.${at}.>`,
      );
  }
  return [...new Set(asks)];
}

/** The bus's own settings file. `keyOf` gives the key of a service. Answers to one service are addressed to it, and no other can read them. */
export function busFile(keyOf, prefix = 'INTAFACED') {
  const users = [
    ...Object.entries(ON_THE_BUS).map(([user, rights]) => [user, mayAsk(user, rights, prefix)]),
    [MAKES_STREAMS, ['$JS.API.INFO', ...['CREATE', 'UPDATE', 'INFO'].map((what) => `$JS.API.STREAM.${what}.*`)]],
  ].map(([user, publish]) => ({ user, password: keyOf(user), permissions: { publish, subscribe: [`_INBOX.${user}.>`] } }));
  return `${JSON.stringify(
    { server_name: 'intafaced-nats', http_port: 8222, jetstream: { store_dir: '/data' }, authorization: { users } },
    null,
    2,
  )}\n`;
}
