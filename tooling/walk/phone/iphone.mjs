// An iPhone in Apple's simulator. Its screen is touched by Apple's own test runner (WebDriverAgent over XCTest), so a touch goes through iOS,
// its keyboard and its bars like a finger's. What the page holds is read through Safari's Web Inspector, which changes nothing in it.
import { execFileSync, spawn } from 'node:child_process';
import { globSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';

const SAFARI = 'com.apple.mobilesafari';
const HAND = 'com.facebook.WebDriverAgentRunner.xctrunner';
const AT = 'http://127.0.0.1:8100';
const fail = (why) => {
  throw new Error(why);
};
const id = process.env.PHONE_ID;
const sim = (...args) =>
  execFileSync('xcrun', ['simctl', ...args], { encoding: 'utf8', maxBuffer: 1 << 26, timeout: 90_000, stdio: ['ignore', 'pipe', 'pipe'] });

/** One open line to Safari, and the page that lies in front. */
async function inspector(say) {
  const sockets = execFileSync('sh', ['-c', 'lsof -aUc launchd_sim 2>/dev/null || true'], { encoding: 'utf8' });
  const at = /\/\S*webinspectord_sim\.socket/.exec(sockets)?.[0] ?? fail('the simulator has no Web Inspector');
  const bridge = spawn('python3', ['-I', path.join(import.meta.dirname, 'inspector.py'), at], { stdio: ['pipe', 'pipe', 'inherit'] });
  const me = randomUUID().toUpperCase();
  const apps = new Map();
  const pages = new Map();
  const waits = new Map();
  let now = null;
  let count = 0;
  const send = (selector, more = {}) =>
    bridge.stdin.write(`${JSON.stringify({ __selector: selector, __argument: { WIRConnectionIdentifierKey: me, ...more } })}\n`);
  const list = (app) => send('_rpc_forwardGetListing:', { WIRApplicationIdentifierKey: app });
  const isOurs = (a) =>
    a?.WIRApplicationBundleIdentifierKey === SAFARI ||
    apps.get(a?.WIRHostApplicationIdentifierKey)?.WIRApplicationBundleIdentifierKey === SAFARI;
  createInterface({ input: bridge.stdout }).on('line', (line) => {
    const { __selector: selector, __argument: a } = JSON.parse(line);
    if (selector === '_rpc_reportConnectedApplicationList:') {
      for (const [key, one] of Object.entries(a.WIRApplicationDictionaryKey)) apps.set(key, one);
      for (const [key, one] of apps) if (isOurs(one)) list(key);
    } else if (selector === '_rpc_applicationConnected:' || selector === '_rpc_applicationUpdated:') {
      apps.set(a.WIRApplicationIdentifierKey, a);
      if (isOurs(a)) list(a.WIRApplicationIdentifierKey);
    } else if (selector === '_rpc_applicationDisconnected:') {
      apps.delete(a.WIRApplicationIdentifierKey);
      pages.delete(a.WIRApplicationIdentifierKey);
      if (now?.app === a.WIRApplicationIdentifierKey) now = null;
    } else if (selector === '_rpc_applicationSentListing:') {
      pages.set(a.WIRApplicationIdentifierKey, Object.values(a.WIRListingKey ?? {}));
    } else if (selector === '_rpc_applicationSentData:') {
      const said = JSON.parse(a.WIRMessageDataKey);
      if (said.method === 'Target.targetCreated' && !said.params.targetInfo.isProvisional && now)
        now.target = said.params.targetInfo.targetId;
      if (said.method === 'Target.didCommitProvisionalTarget' && now) now.target = said.params.newTargetId;
      if (said.method === 'Target.targetDestroyed' && now?.target === said.params.targetId) now.target = null;
      const inner = said.method === 'Target.dispatchMessageFromTarget' ? JSON.parse(said.params.message) : said;
      // An error on the outer message belongs to the one it carried.
      const one = waits.get(inner.id);
      if (one && (inner !== said || said.error)) {
        waits.delete(inner.id);
        if (inner.error) one.no(Error(inner.error.message ?? String(inner.error)));
        else one.ok(inner.result);
      }
    }
  });
  send('_rpc_reportIdentifier:');
  const front = async () => {
    for (const end = performance.now() + 20_000; performance.now() < end; await wait(200)) {
      if (now?.target) return now;
      for (const [key, one] of apps) if (isOurs(one)) list(key);
      await wait(200);
      const all = [...pages].flatMap(([app, some]) =>
        some.map((p) => ({ app, page: p.WIRPageIdentifierKey, url: p.WIRURLKey, type: p.WIRTypeKey })),
      );
      const one = all.filter((p) => /Web/.test(p.type ?? 'Web') && /^https?:/.test(p.url ?? '')).at(-1);
      if (!one || (now?.app === one.app && now.page === one.page && performance.now() - now.since < 4000)) continue;
      now = { ...one, sender: randomUUID().toUpperCase(), target: null, since: performance.now() };
      send('_rpc_forwardSocketSetup:', { WIRApplicationIdentifierKey: now.app, WIRPageIdentifierKey: now.page, WIRSenderKey: now.sender });
    }
    return fail(
      `Safari shows no page to read. Apps: ${[...apps.values()].map((a) => a.WIRApplicationBundleIdentifierKey).join(', ')}; pages: ${JSON.stringify([...pages.values()].flat().map((p) => p.WIRURLKey))}`,
    );
  };
  const call = async (method, params) => {
    for (let go = 1; ; go++) {
      const { app, page, sender, target } = await front();
      const no = ++count;
      const answer = new Promise((ok, no2) => waits.set(no, { ok, no: no2 }));
      const message = JSON.stringify({ id: no, method, params });
      const data = JSON.stringify({ id: no, method: 'Target.sendMessageToTarget', params: { targetId: target, message } });
      send('_rpc_forwardSocketData:', {
        WIRApplicationIdentifierKey: app,
        WIRPageIdentifierKey: page,
        WIRSenderKey: sender,
        WIRSocketDataKey: data,
      });
      const late = wait(8000).then(() => fail('Safari did not answer in 8 s'));
      try {
        return await Promise.race([answer, late]);
      } catch (e) {
        late.catch(() => {});
        waits.delete(no);
        // The page was changed for another one meanwhile.
        if (go === 3) throw e;
        say(`inspector: ${e.message}, once more`);
        now = null;
      }
    }
  };
  return {
    async run(expression) {
      const { result, wasThrown } = await call('Runtime.evaluate', { expression, returnByValue: true, objectGroup: 'walk' });
      if (wasThrown) fail(`in the page: ${result.description ?? result.value}`);
      return result.value;
    },
    pages: () => [...pages.values()].flat().map((p) => p.WIRURLKey),
    again: () => (now = null),
  };
}

export async function iphone({ say }) {
  sim('bootstatus', id, '-b');
  const device = JSON.parse(sim('list', 'devices', '-j')).devices;
  const [runtime, one] = Object.entries(device).flatMap(([r, all]) => all.filter((d) => d.udid === id).map((d) => [r, d]))[0];
  say(`booted: ${one.name}, ${runtime.split('.').at(-1)}`);
  // With a Mac's keyboard plugged in the phone shows none of its own.
  execFileSync('defaults', ['write', 'com.apple.iphonesimulator', 'ConnectHardwareKeyboard', '-bool', 'false']);
  execFileSync('open', ['-a', 'Simulator', '--args', '-CurrentDeviceUDID', id]);
  sim('keychain', id, 'add-root-cert', path.join(process.env.RUNNER_TEMP, 'door', 'cert.pem'));
  const [runner] = globSync('**/WebDriverAgentRunner-Runner.app', { cwd: path.join(process.env.RUNNER_TEMP, 'hand') });
  sim('install', id, path.join(process.env.RUNNER_TEMP, 'hand', runner));
  const wake = () =>
    execFileSync('xcrun', ['simctl', 'launch', '--terminate-running-process', id, HAND], {
      env: { ...process.env, SIMCTL_CHILD_USE_PORT: '8100', SIMCTL_CHILD_WDA_PRODUCT_BUNDLE_IDENTIFIER: HAND },
      encoding: 'utf8',
    });
  let session = null;
  const ask = async (method, at, body) => {
    const r = await fetch(AT + at, {
      method,
      ...(body && { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
      signal: AbortSignal.timeout(60_000),
    });
    const said = await r.json();
    if (!r.ok) fail(`the hand: ${said.value?.message ?? r.status} (${at})`);
    return said.value;
  };
  const hand = (method, at, body) => ask(method, `/session/${session}${at}`, body);
  wake();
  for (const end = performance.now() + 90_000; ; await wait(500)) {
    if (await ask('GET', '/status').catch(() => null)) break;
    if (performance.now() > end) fail('the hand did not come up in 90 s');
  }
  session = (await ask('POST', '/session', { capabilities: { alwaysMatch: {} } })).sessionId;
  await hand('POST', '/appium/settings', { settings: { waitForIdleTimeout: 0, animationCoolOffTimeout: 0, snapshotMaxDepth: 60 } });
  say('the hand is there');
  // A phone that was started for the first time still sorts itself out for some minutes and lets a link wait too long.
  const open = (url) => {
    for (let go = 1; ; go++)
      try {
        return sim('openurl', id, url);
      } catch (e) {
        if (go === 5) throw e;
        say(`the link waits: ${e.message.split('\n')[2] ?? e.message}`);
      }
  };
  const touch = (moves) =>
    hand('POST', '/actions', { actions: [{ type: 'pointer', id: 'finger', parameters: { pointerType: 'touch' }, actions: moves }] });
  const move = (x, y, duration = 0) => ({ type: 'pointerMove', duration, x: Math.round(x), y: Math.round(y), origin: 'viewport' });
  const quoted = (x) => `'${x.replaceAll("'", "\\'")}'`;
  const native = {
    find: (label) =>
      hand('POST', '/elements', {
        using: 'predicate string',
        value: `label == ${quoted(label)} OR name == ${quoted(label)} OR value == ${quoted(label)}`,
      }),
    async tap(label, most = 8000) {
      for (const end = performance.now() + most; ; await wait(400)) {
        const all = await native.find(label);
        const one = all.at(-1);
        if (one) return hand('POST', `/element/${one.ELEMENT ?? Object.values(one)[0]}/click`, {});
        if (performance.now() > end) fail(`the phone itself shows no "${label}"`);
      }
    },
    /** What iOS itself shows around and over the page, by name. */
    async says(max = 2500) {
      const xml = await hand('GET', '/source');
      return [...xml.matchAll(/<XCUIElementType(\w+)[^>]*?\blabel="([^"]+)"[^>]*?visible="true"/g)]
        .map(([, kind, label]) => `${kind} "${label.slice(0, 60)}"`)
        .filter((x, i, all) => all.indexOf(x) === i)
        .join(', ')
        .slice(0, max);
    },
    source: () => hand('GET', '/source'),
    hand,
    ask,
    sim,
  };
  const reads = await inspector(say);
  return {
    kind: 'iphone',
    says: `${one.name}, ${runtime.split('.').at(-1).replace('-', ' ').replaceAll('-', '.')}, Safari`,
    native,
    open,
    run: reads.run,
    pages: reads.pages,
    again: reads.again,
    /** Points on the glass for one pixel of the page. */
    per: () => 1,
    middle: async () => {
      const { width, height } = await hand('GET', '/window/size');
      return { x: width / 2, y: height * 0.4 };
    },
    touch: (x, y, ms) => touch([move(x, y), { type: 'pointerDown' }, { type: 'pause', duration: ms }, { type: 'pointerUp' }]),
    drag: (from, to, ms) =>
      touch([move(from.x, from.y), { type: 'pointerDown' }, { type: 'pause', duration: 40 }, move(to.x, to.y, ms), { type: 'pointerUp' }]),
    type: (text) => hand('POST', '/wda/keys', { value: [text] }),
    async hideKeys() {
      for (const label of ['Done', 'selected']) if ((await native.find(label)).length) return native.tap(label);
      return fail('the keyboard has no Done');
    },
    picture(file) {
      const at = `${file}.jpg`;
      sim('io', id, 'screenshot', '--type=jpeg', at);
      return at;
    },
    away: () => ask('POST', '/wda/homescreen', {}),
    back: () => hand('POST', '/wda/apps/activate', { bundleId: SAFARI }),
    turn: (how) => hand('POST', '/orientation', { orientation: how === 'sideways' ? 'LANDSCAPE' : 'PORTRAIT' }),
    /** As in Settings, Display & Brightness, Text Size. */
    letters: (size) =>
      sim(
        'ui',
        id,
        'content_size',
        { usual: 'large', large: 'extra-extra-extra-large', most: 'accessibility-extra-extra-extra-large' }[size] ?? size,
      ),
    log: (text) => writeFileSync(path.join(process.env.RUNNER_TEMP, 'hand.log'), text, { flag: 'a' }),
    readFile: (f) => readFileSync(f, 'utf8'),
  };
}
