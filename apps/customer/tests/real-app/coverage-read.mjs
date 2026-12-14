import { execFile } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';

/**
 * Reads a page's script coverage over its CDP session (journey.mjs readCoverage), giving up after `within` ms.
 *
 * Chromium answers Profiler.takePreciseCoverage on the page's own main thread, so a page whose script never yields (a
 * frozen renderer) never answers. Every close path reads coverage first (the test's context, a founder's console, the
 * browser, the journeyReach fixture), so an unbounded read there holds a timed-out step's teardown, and its whole shard,
 * until the shard's time limit. Resolves to the coverage result, or rejects with a `stuck` error once `within` ms pass
 * with no answer; the error's `asked` is the unanswered read, for `ranWhileStuck`.
 */
const COVERAGE_READ_MS = 15_000;

export async function takeCoverage(cdp, { within = COVERAGE_READ_MS } = {}) {
  const signal = AbortSignal.timeout(within);
  const asked = cdp.send('Profiler.takePreciseCoverage');
  const late = new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(Object.assign(new Error(`no coverage answer in ${within} ms`), { stuck: true, asked })), {
      once: true,
    });
  });
  const { result } = await Promise.race([asked, late]);
  return result;
}

/** How many of the busiest functions a frozen page is described by. */
const BUSIEST = 5;

/**
 * What a frozen page was running, in words for the run's log: its script is stopped, which lets the unanswered coverage
 * read (`asked`) answer, and the functions called most since the last read are named, so a loop stands out by its count.
 * A script that never stops means the page is frozen outside its own script. `where(url, offset)` names a function's
 * place in the source. The page's script is dead after this: the caller closes the page.
 */
export async function ranWhileStuck(cdp, asked, { where = (url, offset) => `${url}:${offset}`, within = 5_000 } = {}) {
  const signal = AbortSignal.timeout(within);
  const late = new Promise((resolve) => signal.addEventListener('abort', () => resolve(null), { once: true }));
  const answer = await Promise.race([
    Promise.all([asked, cdp.send('Runtime.terminateExecution')]).then(
      ([read]) => read.result,
      () => null,
    ),
    late,
  ]);
  if (!answer) return 'its script did not stop: frozen outside its own script, or closed';
  const busiest = answer
    .flatMap(({ url, functions }) =>
      functions.map((f) => ({ url, name: f.functionName || '(unnamed)', at: f.ranges[0].startOffset, count: f.ranges[0].count })),
    )
    .filter((f) => f.url && f.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, BUSIEST);
  return `its script was stopped; called most: ${busiest.map((f) => `${f.name} ${f.count}x (${where(f.url, f.at)})`).join(', ') || 'nothing counted'}`;
}

/** How many of a busy process's busiest threads are named. */
const BUSIEST_THREADS = 3;

/** A Linux thread's state letter, kernel wait and CPU ticks (user + system), from its proc files; null where there are none (macOS). */
function threadAt(dir) {
  try {
    const stat = readFileSync(`${dir}/stat`, 'utf8');
    const end = stat.lastIndexOf(')');
    const fields = stat.slice(end + 2).split(' ');
    let wait = '';
    try {
      wait = readFileSync(`${dir}/wchan`, 'utf8').trim();
    } catch {
      /* a kernel that hides wchan: the state alone */
    }
    return {
      name: stat.slice(stat.indexOf('(') + 1, end),
      state: fields[0],
      wait: wait === '0' ? '' : wait,
      ticks: Number(fields[11]) + Number(fields[12]),
    };
  } catch {
    return null;
  }
}

function threadsOf(pid, proc) {
  try {
    return new Map(readdirSync(`${proc}/${pid}/task`).map((tid) => [tid, threadAt(`${proc}/${pid}/task/${tid}`)]));
  } catch {
    return new Map();
  }
}

const TICKS_PER_SECOND = 100;

const kept = (list) =>
  list.filter((p) => p.type === 'browser' || p.type === 'renderer' || p.type === 'GPU' || /NetworkService/.test(p.type));
const kindOf = (p) => (p.type === 'GPU' ? 'gpu' : /NetworkService/.test(p.type) ? 'network' : p.type);

/** The browser process, its renderers, GPU process and network service, with their threads, as `processesWhileStuck` compares them. */
export async function processSample(browserCdp, { proc = '/proc', within = 5_000 } = {}) {
  const signal = AbortSignal.timeout(within);
  const late = new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(new Error(`no process list in ${within} ms`)), { once: true });
  });
  const list = kept((await Promise.race([browserCdp.send('SystemInfo.getProcessInfo'), late])).processInfo);
  return { at: Date.now(), list, threads: new Map(list.map((p) => [p.id, threadsOf(p.id, proc)])) };
}

/**
 * What the browser's renderers did since `before` (a `processSample`) while a page was frozen outside its own script
 * (ranWhileStuck could not stop it), in words for the run's log. A renderer whose main thread runs (`R`) and spends about
 * a second of CPU a second is stuck in the browser's own work (layout, style, paint); one whose main thread sleeps (`S`)
 * on a wait (`futex_do_wait`) is blocked waiting for another process or a lock. Read from the browser's CDP session
 * (SystemInfo.getProcessInfo, given up after `within` ms so a frozen page's close stays bounded) and, on Linux, each process's threads in `proc`.
 */
export async function processesWhileStuck(browserCdp, before, { proc = '/proc', within = 5_000 } = {}) {
  const now = await processSample(browserCdp, { proc, within });
  const seconds = Math.max((now.at - before.at) / 1_000, 0.001);
  const words = now.list.map((p) => {
    const was = before.list.find((q) => q.id === p.id);
    const main = threadAt(`${proc}/${p.id}/task/${p.id}`);
    const then = before.threads.get(p.id);
    const busiest = [...now.threads.get(p.id)]
      .map(([tid, thread]) => ({
        name: tid === String(p.id) ? 'main' : thread?.name,
        used: thread && then?.get(tid) ? thread.ticks - then.get(tid).ticks : 0,
      }))
      .filter((t) => t.used > 0)
      .sort((a, b) => b.used - a.used)
      .slice(0, BUSIEST_THREADS)
      .map((t) => `${t.name} ${(t.used / TICKS_PER_SECOND / seconds).toFixed(2)}`);
    return [
      `${kindOf(p)} ${p.id}`,
      was ? `cpu ${((p.cpuTime - was.cpuTime) / seconds).toFixed(2)} s/s` : 'cpu not read',
      main ? `main ${main.state}${main.wait ? ` ${main.wait}` : ''}` : 'main not read',
      ...(busiest.length ? [`busiest ${busiest.join(', ')}`] : []),
    ].join(', ');
  });
  return `over ${seconds.toFixed(1)} s: ${words.length ? words.join('; ') : 'no renderer named'}`;
}

/** How many frames of a frozen process's main thread are named. */
const STACK_FRAMES = 16;

/** Runs a command, killed after `within` ms; resolves its exit code and output, never rejects. */
function runBounded(cmd, args, within) {
  return new Promise((resolve) => {
    execFile(
      cmd,
      args,
      { timeout: within, killSignal: 'SIGKILL', maxBuffer: 4 * 1024 * 1024, env: { ...process.env, DEBIAN_FRONTEND: 'noninteractive' } },
      (error, stdout, stderr) =>
        resolve({ code: error ? (typeof error.code === 'number' ? error.code : 1) : 0, out: `${stdout}${stderr}` }),
    );
  });
}

const asRoot = (cmd, args) => (process.getuid?.() === 0 ? [cmd, args] : ['sudo', ['-n', cmd, ...args]]);

const debuggers = new WeakMap(); // run -> its debugger, found once
/**
 * A debugger that may attach to the browser's processes: gdb, run as root (a renderer is not the test's child, so Yama's
 * ptrace scope refuses it otherwise). A GitHub-hosted runner has passwordless sudo but no gdb, so there it is installed
 * the first time a page freezes, never on a run where none does. Resolves `{ gdb }` or `{ why }`.
 */
function debuggerFor(run) {
  if (!debuggers.has(run)) debuggers.set(run, findDebugger(run));
  return debuggers.get(run);
}
async function findDebugger(run) {
  {
    if (process.platform !== 'linux') return { why: 'reads Linux processes' };
    if (process.getuid?.() !== 0 && (await run('sudo', ['-n', 'true'], 5_000)).code !== 0)
      return { why: 'no root: sudo asks for a password' };
    if ((await run(...asRoot('gdb', ['--version']), 10_000)).code === 0) return { gdb: true };
    if (process.env.GITHUB_ACTIONS !== 'true') return { why: 'no gdb on this machine' };
    const install = asRoot('apt-get', ['install', '-y', '-q', '--no-install-recommends', 'gdb']);
    if ((await run(...install, 120_000)).code !== 0) {
      await run(...asRoot('apt-get', ['update', '-q']), 120_000);
      if ((await run(...install, 120_000)).code !== 0) return { why: 'gdb not installed' };
    }
    return { gdb: true };
  }
}

/** A process's mapped files as [start, end, file offset, file name], for naming a stripped frame by its library and offset. */
function parseMaps(text) {
  return text
    .split('\n')
    .map((line) => line.trim().split(/\s+/))
    .filter((f) => f.length >= 6 && f[5].startsWith('/'))
    .map(([range, , offset, , , file]) => {
      const [start, end] = range.split('-').map((h) => BigInt(`0x${h}`));
      return { start, end, offset: BigInt(`0x${offset}`), name: file.split('/').pop() };
    });
}

/** gdb's backtrace of one thread (the attached process's main thread) in words: each frame's function where it has a name, and its library and offset. */
export function framesInWords(backtrace, mapsText = '') {
  const maps = parseMaps(mapsText);
  const frames = [];
  for (const line of backtrace.split('\n')) {
    const m = /^#\d+\s+(?:(0x[0-9a-f]+) in )?(\S+)(?:.*? from (\S+))?/.exec(line.trim());
    if (!m) continue;
    const [, address, name, from] = m;
    if (address && BigInt(address) === 0n) continue; // the unwinder's end, no frame
    let place = from ? from.split('/').pop() : '';
    if (address) {
      const at = BigInt(address);
      const map = maps.find((r) => at >= r.start && at < r.end);
      if (map) place = `${map.name}+0x${(at - map.start + map.offset).toString(16)}`;
      else if (!place) place = address;
    }
    frames.push([name === '??' ? '' : name, place].filter(Boolean).join(' '));
    if (frames.length === STACK_FRAMES) break;
  }
  return frames;
}

/**
 * Where each of the browser's processes (`list`, a processSample's) was waiting while a page was frozen outside its own
 * script, in words for the run's log: its main thread's user-space stack, read with gdb as root. `futex_do_wait` says only
 * that a thread waits; the stack says on what (a synchronous IPC to the GPU or the browser, a lock, a task). Each process is
 * given up after `within` ms, and finding (or, on CI, installing) gdb after `findWithin` ms, so a frozen page's close
 * stays bounded. `run(cmd, args, within)` is the command runner.
 */
export async function stacksWhileStuck(list, { run = runBounded, within = 30_000, findWithin = 180_000 } = {}) {
  const signal = AbortSignal.timeout(findWithin);
  const late = new Promise((resolve) =>
    signal.addEventListener('abort', () => resolve({ why: `no debugger in ${findWithin} ms` }), { once: true }),
  );
  const ready = await Promise.race([debuggerFor(run), late]);
  if (!ready?.gdb) return `stacks not read: ${ready?.why ?? 'no debugger'}`;
  const words = await Promise.all(
    list.map(async (p) => {
      const pid = String(p.id);
      const [maps, bt] = await Promise.all([
        run(...asRoot('cat', [`/proc/${pid}/maps`]), within),
        run(
          ...asRoot('gdb', [
            '-p',
            pid,
            '-batch',
            '-nx',
            '-q',
            '-ex',
            'set pagination off',
            '-ex',
            'set print frame-arguments none',
            '-ex',
            `bt ${STACK_FRAMES}`,
          ]),
          within,
        ),
      ]);
      const frames = framesInWords(bt.out, maps.code === 0 ? maps.out : '');
      return `${kindOf(p)} ${pid} main: ${frames.length ? frames.join(' < ') : `not read (gdb exit ${bt.code})`}`;
    }),
  );
  return `stacks: ${words.length ? words.join('; ') : 'no process named'}`;
}

/**
 * Which side of a page frozen outside its own script stopped answering, in words for the run's log. A new DevTools session
 * (`openSession()`) asks the browser for the page's history, which the browser process answers itself, and asks the page
 * to evaluate `1`, which its renderer's main thread answers. The browser answering and the page not means the renderer's
 * main thread is held in a wait of its own (a synchronous call another process never answers); both answering means the
 * page's earlier sessions stopped being answered while the page itself still runs; neither means the browser is stuck.
 * Each ask is given up after `within` ms, so a frozen page's close stays bounded.
 */
export async function sidesAnswering(openSession, { within = 5_000 } = {}) {
  const bounded = (asked) => {
    const started = Date.now();
    const signal = AbortSignal.timeout(within);
    return Promise.race([
      Promise.resolve(asked).then(
        (value) => ({ value, words: `answered in ${Date.now() - started} ms` }),
        (e) => ({ words: `refused: ${e?.message ?? e}` }),
      ),
      new Promise((resolve) => signal.addEventListener('abort', () => resolve({ words: `no answer in ${within} ms` }), { once: true })),
    ]);
  };
  const opened = await bounded(openSession());
  if (!opened.value) return `a new session: ${opened.words}`;
  const session = opened.value;
  const [browser, page] = await Promise.all([
    bounded(session.send('Page.getNavigationHistory')),
    bounded(session.send('Runtime.evaluate', { expression: '1', returnByValue: true })),
  ]);
  session.detach?.().catch(() => {});
  return `a new session: the browser ${browser.words}, the page ${page.words}`;
}
