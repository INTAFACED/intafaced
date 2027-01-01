// An Android phone in Google's emulator. Its screen is touched with Android's own `input`, so a touch goes through Android, its keyboard and its
// bars like a finger's. What the page holds is read through Chrome's own inspector, which changes nothing in it.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const CHROME = 'com.android.chrome';
const PORT = 9333;
const fail = (why) => {
  throw new Error(why);
};
const adb = (...args) =>
  execFileSync('adb', args, { encoding: 'utf8', maxBuffer: 1 << 27, timeout: 90_000, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
/** The emulator can end itself. Then nothing else here means anything, and its own last words say why. */
const shell = (...args) => {
  try {
    return adb('shell', ...args);
  } catch (e) {
    if (!/no devices|offline|closed/.test(e.message)) throw e;
    const killed = execFileSync('sh', ['-c', 'sudo dmesg | grep -iE "oom|killed process|segfault|trap" | tail -5; free -m | head -2'], {
      encoding: 'utf8',
    });
    return fail(`the phone is gone: ${readFileSync(path.join(process.env.RUNNER_TEMP, 'boot.log'), 'utf8').slice(-900)} ${killed}`);
  }
};
const quoted = (x) => `'${String(x).replaceAll("'", `'\\''`)}'`;

/** The page in front, asked through Chrome's own port. */
function inspector() {
  let line = null;
  let count = 0;
  const pages = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).filter((p) => p.type === 'page');
  const front = async () => {
    if (line?.readyState === 1) return line;
    for (const end = performance.now() + 30_000; performance.now() < end; await wait(300)) {
      const one = (await pages().catch(() => [])).find((p) => /^https?:/.test(p.url));
      if (!one) continue;
      line = new WebSocket(one.webSocketDebuggerUrl);
      await new Promise((ok, no) => {
        line.onopen = ok;
        line.onerror = () => no(Error('Chrome closed the line'));
      });
      return line;
    }
    return fail('Chrome shows no page to read');
  };
  const call = async (method, params) => {
    const to = await front();
    const id = ++count;
    return new Promise((ok, no) => {
      const over = (f, x) => {
        clearTimeout(late);
        to.removeEventListener('message', hears);
        f(x);
      };
      const hears = ({ data }) => {
        const said = JSON.parse(data);
        if (said.id === id) over(said.error ? no : ok, said.error ? Error(said.error.message) : said.result);
      };
      const late = setTimeout(() => over(no, Error('Chrome did not answer in 10 s')), 10_000);
      to.addEventListener('message', hears);
      to.send(JSON.stringify({ id, method, params }));
    });
  };
  return {
    async run(expression) {
      const ask = () => call('Runtime.evaluate', { expression, returnByValue: true });
      // While it changes the page an answer gets lost.
      const { result, exceptionDetails } = await ask().catch(() => ((line = null), ask()));
      if (exceptionDetails) fail(`in the page: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`);
      return result.value;
    },
    pages: async () => (await pages()).map((p) => p.url),
    again: () => {
      line?.close();
      line = null;
    },
    call,
  };
}

export async function android({ say, zone, door, spki }) {
  const boots = async () => {
    for (const end = performance.now() + 300_000; !up(); await wait(1000)) {
      if (performance.now() > end)
        fail(`the phone did not start in 5 minutes: ${readFileSync(path.join(process.env.RUNNER_TEMP, 'boot.log'), 'utf8').slice(-600)}`);
    }
  };
  const up = () => {
    try {
      return shell('getprop', 'sys.boot_completed') === '1';
    } catch {
      return false;
    }
  };
  await boots();
  const release = shell('getprop', 'ro.build.version.release');
  const version = /versionName=(\S+)/.exec(shell('dumpsys', 'package', CHROME))?.[1] ?? fail('there is no Chrome on this phone');
  say(`booted: ${shell('getprop', 'ro.product.model')}, Android ${release}, Chrome ${version}`);
  const flags = [
    `--host-resolver-rules=MAP *.${zone}:443 127.0.0.1:8443`,
    `--ignore-certificate-errors-spki-list=${spki}`,
    '--ignore-certificate-errors',
    '--disable-features=Vulkan',
    '--disable-fre',
    '--no-first-run',
    '--no-default-browser-check',
  ];
  const settings = path.join(process.env.RUNNER_TEMP, 'chrome-command-line');
  writeFileSync(settings, `_ ${flags.map((f) => (f.includes(' ') ? `"${f}"` : f)).join(' ')}\n`);
  adb('push', settings, '/data/local/tmp/chrome-command-line');
  shell('am', 'set-debug-app', '--persistent', CHROME);
  shell('am', 'force-stop', CHROME);
  // Else it asks for its own notices before it shows the first page.
  shell('pm', 'grant', CHROME, 'android.permission.POST_NOTIFICATIONS');
  shell('settings', 'put', 'secure', 'show_ime_with_hard_keyboard', '1');
  // The door stands on this machine, and the phone reaches it over its cable.
  const cables = () => {
    adb('reverse', 'tcp:8443', `tcp:${door.split(':')[1]}`);
    adb('forward', `tcp:${PORT}`, 'localabstract:chrome_devtools_remote');
  };
  cables();
  const open = (url) =>
    shell('am', 'start', '-n', `${CHROME}/com.google.android.apps.chrome.Main`, '-a', 'android.intent.action.VIEW', '-d', quoted(url));
  const [width, height] = /(\d+)x(\d+)/.exec(shell('wm', 'size')).slice(1).map(Number);
  const tree = () => {
    shell('uiautomator', 'dump', '/sdcard/ui.xml');
    return shell('cat', '/sdcard/ui.xml');
  };
  const all = () =>
    [...tree().matchAll(/<node [^>]*>/g)].map(([n]) => {
      const of = (name) => new RegExp(`\\b${name}="([^"]*)"`).exec(n)?.[1] ?? '';
      const [l, t, r, b] = of('bounds').match(/\d+/g).map(Number);
      return {
        text: of('text') || of('content-desc'),
        id: of('resource-id'),
        kind: of('class').split('.').at(-1),
        x: (l + r) / 2,
        y: (t + b) / 2,
        l,
        t,
        r,
        b,
      };
    });
  const native = {
    find: (label) => all().filter((n) => n.text === label || n.id.endsWith(`/${label}`)),
    async tap(label, most = 8000) {
      for (const end = performance.now() + most; ; await wait(400)) {
        const one = native.find(label).at(-1);
        if (one) return shell('input', 'tap', one.x, one.y);
        if (performance.now() > end) fail(`the phone itself shows no "${label}"`);
      }
    },
    /** Chooses from the list a field opened, which Android draws itself. */
    async pick(label) {
      for (let i = 0; i < 30; i++) {
        const one = native.find(label).at(-1);
        if (one) return shell('input', 'tap', one.x, one.y);
        shell('input', 'swipe', width / 2, height * 0.75, width / 2, height * 0.3, 250);
        await wait(600);
      }
      return fail(`the list has no "${label}"`);
    },
    says: async (max = 2500) =>
      all()
        .filter((n) => n.text)
        .map((n) => `${n.kind} "${n.text.slice(0, 60)}"`)
        .filter((x, i, some) => some.indexOf(x) === i)
        .join(', ')
        .slice(0, max),
    source: async () => tree(),
    shell,
    adb,
  };
  const reads = inspector();
  return {
    kind: 'android',
    says: `${shell('getprop', 'ro.product.model')}, Android ${release}, Chrome ${version}`,
    native,
    open,
    run: reads.run,
    pages: reads.pages,
    again: reads.again,
    call: reads.call,
    /** After the phone ended and started again by itself. */
    async anew() {
      await boots();
      cables();
      reads.again();
    },
    /** Dots of the glass for one pixel of the page. */
    per: (view) => view.dpr,
    middle: async () => (sideways ? { x: height / 2, y: width * 0.45 } : { x: width / 2, y: height * 0.4 }),
    touch: (x, y, ms) =>
      ms > 150
        ? shell('input', 'swipe', Math.round(x), Math.round(y), Math.round(x), Math.round(y), ms)
        : shell('input', 'tap', Math.round(x), Math.round(y)),
    drag: (from, to, ms) => shell('input', 'swipe', ...[from.x, from.y, to.x, to.y, ms].map(Math.round)),
    type: (text) => shell('input', 'text', quoted(text.replaceAll(' ', '%s'))),
    hideKeys: () => shell('input', 'keyevent', 'KEYCODE_BACK'),
    picture(file) {
      const at = `${file}.png`;
      writeFileSync(at, execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 1 << 27, timeout: 30_000 }));
      return at;
    },
    away: () => shell('input', 'keyevent', 'KEYCODE_HOME'),
    back: () => shell('am', 'start', '-n', `${CHROME}/com.google.android.apps.chrome.Main`),
    turn(how) {
      sideways = how === 'sideways';
      shell('settings', 'put', 'system', 'accelerometer_rotation', '0');
      shell('settings', 'put', 'system', 'user_rotation', sideways ? '1' : '0');
    },
    /** As in Settings, Display, Font size. */
    letters: (size) => shell('settings', 'put', 'system', 'font_scale', { usual: '1.0', large: '1.3', most: '2.0' }[size] ?? size),
  };
}
let sideways = false;
