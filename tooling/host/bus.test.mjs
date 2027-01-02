import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { busFile, keyName, MAKES_STREAMS, namesOf, ON_THE_BUS } from './bus.mjs';
import { busSettings } from './settings.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const read = (path) => readFileSync(`${ROOT}/${path}`, 'utf8');
const PART_OF = new Map(
  [...read('packages/events/src/catalog.ts').matchAll(/export const (\w+) = defineEvent\(\s*'([a-z-]+)'/g)].map((m) => [m[1], m[2]]),
);

/** What the code of each service says and hears, by the events it names there. */
function inCode() {
  const found = {};
  const files = execFileSync('git', ['ls-files', 'services/*/src/*', 'crates/svc-*/src/*'], { cwd: ROOT, encoding: 'utf8' }).split('\n');
  for (const file of files.filter((one) => /\.(?:ts|rs)$/.test(one) && !/test/.test(one))) {
    const service = file.split('/')[1];
    const text = read(file);
    const at = (found[service] ??= { says: new Set(), hears: new Set() });
    for (const [, part] of text.matchAll(/"intafaced\.([a-z-]+)\.[a-z_]+\.[a-z_]+"/g)) at.says.add(part);
    for (const [, name] of text.matchAll(/\bpublish\w*\(\s*'(\w+)'/g)) if (PART_OF.has(name)) at.says.add(PART_OF.get(name));
    for (const [, name] of text.matchAll(/\bsubscribe\w*\(\s*'(\w+)'/g)) if (PART_OF.has(name)) at.hears.add(PART_OF.get(name));
    // svc-notify keeps its list of what it hears in a table.
    if (file === 'services/svc-notify/src/events.ts')
      for (const [, name] of text.matchAll(/\b(\w+)\b/g)) if (PART_OF.has(name)) at.hears.add(PART_OF.get(name));
  }
  return found;
}

// Catches: a service that says or hears something new and is refused on a real server alone, where the beta's bus lets it.
test('each service may say and hear on the bus what its code does, and says nothing for another part', () => {
  assert.ok(PART_OF.size > 40, 'the catalog was read');
  const found = inCode();
  assert.ok(found['svc-trade'].says.has('trade') && found['svc-trade'].hears.has('identity') && found['svc-notify'].hears.size > 5);
  for (const [service, { says, hears }] of Object.entries(found)) {
    if (says.size + hears.size === 0) continue;
    const may = ON_THE_BUS[service];
    assert.ok(may, `${service} is on the bus and has no key there (tooling/host/bus.mjs)`);
    for (const part of says) assert.equal(part, may.says, `${service} tells the news of ${part}`);
    for (const part of hears) assert.ok(may.hears.includes(part), `${service} hears ${part}`);
  }
});

// Catches: a service signed in as another one, or as nobody, and a key that everybody knows.
test('each signs in as itself, with a key of its own, and reads only its own answers', () => {
  const { authorization } = JSON.parse(busFile((name) => `key of ${name}`));
  const yml = read('tooling/host/host.yml');
  const names = [...Object.keys(ON_THE_BUS), MAKES_STREAMS];
  assert.deepEqual(
    authorization.users.map((one) => one.user),
    names,
  );
  for (const { user, password, permissions } of authorization.users) {
    assert.equal(password, `key of ${user}`);
    assert.deepEqual(permissions.subscribe, [`_INBOX.${user}.>`]);
    for (const subject of permissions.publish) assert.doesNotMatch(subject, /^(?:>|\*|\$JS\.>|\$JS\.API\.>|intafaced\.>)/, user);
    const block = yml.split(`\n  ${user}:\n`)[1]?.split(/\n {2}\S/)[0] ?? '';
    assert.ok(block.includes(`nats://${user}:\${${keyName(user)}:?}@nats:4222`), `host.yml gives ${user} its own address`);
  }
});

// Catches: a service that takes the news away from another one by listening under its name, and one that listens under a name the bus doesn't
// know, which a real server alone refuses.
test('each listens only under names of its own, and every name in its code is one of them', () => {
  const { authorization } = JSON.parse(busFile((name) => `key of ${name}`));
  const files = execFileSync('git', ['ls-files', 'services/*/src/*'], { cwd: ROOT, encoding: 'utf8' }).split('\n');
  let seen = 0;
  for (const { user, permissions } of authorization.users) {
    const own = new RegExp(`^${user.replace(/^svc-/, '')}-`);
    for (const subject of permissions.publish) {
      const [, name] = /^\$JS\.(?:ACK|API\.CONSUMER\.(?:CREATE|INFO|MSG\.NEXT))\.[A-Z_]+\.([^.]+)/.exec(subject) ?? [];
      assert.ok(name ? own.test(name) : !/CONSUMER|ACK/.test(subject), `${user} may say ${subject}`);
    }
    if (!ON_THE_BUS[user]?.hears.length) continue;
    const names = namesOf(user);
    const code = files.filter((file) => file.startsWith(`services/${user}/src/`) && file.endsWith('.ts') && !/\btest/.test(file)).map(read);
    for (const [, name] of code.join('\n').matchAll(/(?:durable: |_DURABLE: .*\.default\()['"`]([^'"`]+)/g)) {
      assert.ok(names.includes(name), `${user} listens as ${name}, which doesn't begin with its own name`);
      seen += 1;
    }
  }
  assert.ok(seen > 40, 'the names were read');
});

// Catches: a new version whose services say or hear something new, on a machine that still gives them the rights of the old one.
test('a new version brings its rights on the bus, and a key for a service that is new there', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'bus-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, '.env.d'));
  const keys = [...Object.keys(ON_THE_BUS), MAKES_STREAMS].map(keyName).filter((name) => name !== keyName('svc-trade'));
  writeFileSync(join(root, '.env'), `SITE=a\n${keys.map((name) => `${name}=old${name}\n`).join('')}`);
  writeFileSync(join(root, '.env.d', 'bus.conf'), 'of an older version');
  busSettings(root);
  const env = readFileSync(join(root, '.env'), 'utf8');
  const made = new RegExp(`^${keyName('svc-trade')}=([0-9a-f]{64})$`, 'm').exec(env)?.[1];
  assert.ok(made, 'the new one has a key');
  assert.ok(env.startsWith('SITE=a\n') && keys.every((name) => env.includes(`${name}=old${name}\n`)), 'the others keep theirs');
  const bus = () => readFileSync(join(root, '.env.d', 'bus.conf'), 'utf8');
  const first = bus();
  assert.equal(JSON.parse(first).authorization.users.find((one) => one.user === 'svc-trade').password, made);
  busSettings(root);
  assert.equal(bus(), first);
  assert.equal(readFileSync(join(root, '.env'), 'utf8'), env, 'the second time nothing is made');
});
