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

/** One line to Safari and one to each of its tabs, kept as long as the tab is there. What is asked goes to the tab in sight. */
async function inspector(say) {
  const sockets = execFileSync('sh', ['-c', 'lsof -aUc launchd_sim 2>/dev/null || true'], { encoding: 'utf8' });
  const at = /\/\S*webinspectord_sim\.socket/.exec(sockets)?.[0] ?? fail('the simulator has no Web Inspector');
  // A tab answers one asker alone, so an earlier one has to be gone.
  execFileSync('sh', ['-c', 'pkill -f inspector.py || true']);
  const bridge = spawn('python3', ['-I', path.join(import.meta.dirname, 'inspector.py'), at], { stdio: ['pipe', 'pipe', 'inherit'] });
  const me = randomUUID().toUpperCase();
  const apps = new Map();
  /** By app and page: what it is, who asks it here, and which target of it answers. */
  const tabs = new Map();
  const waits = new Map();
  let front = null;
  let count = 0;
  const send = (selector, more = {}) =>
    bridge.stdin.write(`${JSON.stringify({ __selector: selector, __argument: { WIRConnectionIdentifierKey: me, ...more } })}\n`);
  const isOurs = (a) =>
    a?.WIRApplicationBundleIdentifierKey === SAFARI ||
    apps.get(a?.WIRHostApplicationIdentifierKey)?.WIRApplicationBundleIdentifierKey === SAFARI;
  const list = () => {
    for (const [key, one] of apps) if (isOurs(one)) send('_rpc_forwardGetListing:', { WIRApplicationIdentifierKey: key });
  };
  const listed = (app, pages) => {
    const now = new Set();
    for (const { WIRPageIdentifierKey: page, WIRURLKey: url, WIRTypeKey: type } of pages) {
      if (type && !/WebPage|^WIRTypeWeb$/.test(type)) continue;
      const key = `${app} ${page}`;
      now.add(key);
      const known = tabs.get(key);
      if (known) known.url = url;
      else {
        const tab = { app, page, url, sender: randomUUID().toUpperCase(), target: null };
        tabs.set(key, tab);
        // A tab takes one asker. A second one is left without an answer.
        send('_rpc_forwardSocketSetup:', { WIRApplicationIdentifierKey: app, WIRPageIdentifierKey: page, WIRSenderKey: tab.sender });
      }
    }
    for (const [key, tab] of tabs) if (tab.app === app && !now.has(key)) tabs.delete(key);
  };
  const hears = (tab, said) => {
    const { method, params } = said;
    if (method === 'Target.targetCreated' && params.targetInfo.type === 'page' && !params.targetInfo.isProvisional)
      tab.target = params.targetInfo.targetId;
    if (method === 'Target.didCommitProvisionalTarget' && tab.target === params.oldTargetId) tab.target = params.newTargetId;
    if (method === 'Target.targetDestroyed' && tab.target === params.targetId) tab.target = null;
    const inner = method === 'Target.dispatchMessageFromTarget' ? JSON.parse(params.message) : said;
    const one = waits.get(inner.id);
    // The outer message only says that it was passed on, or that it wasn't.
    if (!one || (inner === said && !said.error)) return;
    waits.delete(inner.id);
    if (inner.error) one.no(Error(inner.error.message ?? String(inner.error)));
    else one.ok(inner.result);
  };
  createInterface({ input: bridge.stdout }).on('line', (line) => {
    const { __selector: selector, __argument: a } = JSON.parse(line);
    if (selector === '_rpc_reportConnectedApplicationList:') {
      for (const [key, one] of Object.entries(a.WIRApplicationDictionaryKey)) apps.set(key, one);
      list();
    } else if (selector === '_rpc_applicationConnected:' || selector === '_rpc_applicationUpdated:') {
      apps.set(a.WIRApplicationIdentifierKey, a);
      if (isOurs(a)) list();
    } else if (selector === '_rpc_applicationDisconnected:') {
      apps.delete(a.WIRApplicationIdentifierKey);
      listed(a.WIRApplicationIdentifierKey, []);
    } else if (selector === '_rpc_applicationSentListing:') listed(a.WIRApplicationIdentifierKey, Object.values(a.WIRListingKey ?? {}));
    else if (selector === '_rpc_applicationSentData:') {
      const tab = [...tabs.values()].find((one) => one.sender === a.WIRDestinationKey);
      if (tab) hears(tab, JSON.parse(a.WIRMessageDataKey));
    }
  });
  send('_rpc_reportIdentifier:');
  const call = async (tab, method, params, most = 8000) => {
    const no = ++count;
    let late;
    const answer = new Promise((ok, no2) => {
      waits.set(no, { ok, no: no2 });
      late = setTimeout(() => no2(Error(`Safari did not answer in ${most / 1000} s`)), most);
    });
    const message = JSON.stringify({ id: no, method, params });
    send('_rpc_forwardSocketData:', {
      WIRApplicationIdentifierKey: tab.app,
      WIRPageIdentifierKey: tab.page,
      WIRSenderKey: tab.sender,
      WIRSocketDataKey: JSON.stringify({ id: no, method: 'Target.sendMessageToTarget', params: { targetId: tab.target, message } }),
    });
    return answer.finally(() => (clearTimeout(late), waits.delete(no)));
  };
  const evaluate = async (tab, expression, most) => {
    const { result, wasThrown } = await call(tab, 'Runtime.evaluate', { expression, returnByValue: true, objectGroup: 'walk' }, most);
    if (wasThrown) fail(`in the page: ${result.description ?? result.value}`);
    return result.value;
  };
  const inSight = async () => {
    for (const end = performance.now() + 20_000; performance.now() < end; await wait(300)) {
      if (front?.target && tabs.get(`${front.app} ${front.page}`) === front) return front;
      list();
      await wait(200);
      for (const tab of [...tabs.values()].reverse())
        if (
          tab.target &&
          /^https?:/.test(tab.url ?? '') &&
          (await evaluate(tab, 'document.visibilityState', 1500).catch(() => null)) === 'visible'
        )
          return (front = tab);
    }
    return fail(`Safari shows no page to read: ${JSON.stringify([...tabs.values()].map((t) => [t.url, t.target]))}`);
  };
  return {
    async run(expression) {
      for (let go = 1; ; go++) {
        const tab = await inSight();
        try {
          return await evaluate(tab, expression);
        } catch (e) {
          // The page was changed for another one meanwhile.
          if (go === 3 || /^in the page/.test(e.message)) throw e;
          say(`inspector: ${e.message}, once more`);
          front = null;
        }
      }
    },
    pages: () => [...tabs.values()].map((t) => t.url),
    again: () => (front = null),
    end: () => bridge.kill(),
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
  await hand('POST', '/appium/settings', { settings: { waitForIdleTimeout: 0, animationCoolOffTimeout: 0, snapshotMaxDepth: 200 } });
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
        if (one) {
          const at = await hand('GET', `/element/${Object.values(one)[0]}/rect`);
          // By its place: a click by name is not heard in iOS's own menus.
          return touch([
            move(at.x + at.width / 2, at.y + at.height / 2),
            { type: 'pointerDown' },
            { type: 'pause', duration: 80 },
            { type: 'pointerUp' },
          ]);
        }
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
    /** Chooses from the list a field opened, which iOS draws itself. */
    async pick(label) {
      const { height } = await hand('GET', '/window/size');
      for (let i = 0; i < 40; i++) {
        // Only inside the list: the page may say the same word.
        const [one] = await hand('POST', '/elements', {
          using: 'xpath',
          value: `//XCUIElementTypeCollectionView//XCUIElementTypeButton[@name="${label}"]`,
        });
        const at = one && (await hand('GET', `/element/${Object.values(one)[0]}/rect`));
        if (at && at.y > 70 && at.y + at.height < height - 50)
          return touch([
            move(at.x + at.width / 2, at.y + at.height / 2),
            { type: 'pointerDown' },
            { type: 'pause', duration: 60 },
            { type: 'pointerUp' },
          ]);
        // The list says how long it is; what stands around it says how much of it is drawn. It opens over the field or under it.
        const [list] = await hand('POST', '/elements', { using: 'xpath', value: '//XCUIElementTypeCollectionView/..' });
        if (!list) {
          if (i > 5) fail('iOS shows no list to choose from');
          await wait(500);
          continue;
        }
        const box = await hand('GET', `/element/${Object.values(list)[0]}/rect`);
        const x = box.x + box.width / 2;
        // A finger beside the list would close it, and one on Safari's bar opens the tabs.
        const foot = Math.min(box.y + box.height - 30, height - 130);
        // Held a moment before it is let go: a flick rolls past the one that is wanted.
        await touch([
          move(x, foot),
          { type: 'pointerDown' },
          move(x, box.y + 40, 350),
          { type: 'pause', duration: 250 },
          { type: 'pointerUp' },
        ]);
        await wait(500);
      }
      return fail(`the list has no "${label}"`);
    },
    keyboard: async () => (await hand('POST', '/elements', { using: 'class name', value: 'XCUIElementTypeKeyboard' })).length > 0,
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
    end: reads.end,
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
    // It says that it can't while the page is still on its way round, and turns all the same.
    turn: (how) =>
      hand('POST', '/orientation', { orientation: how === 'sideways' ? 'LANDSCAPE' : 'PORTRAIT' }).catch((e) => {
        if (!/Unable To Rotate/.test(e.message)) throw e;
      }),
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
