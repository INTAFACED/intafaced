// What the whole set holds under other settings of the memory it asks the system for, tried on one machine turn about.
// Each way: the set starts anew, somebody signed in goes through the app's rooms and stays at a desk, and then everything is counted.
import fs from 'node:fs';
export async function memoryTrials({ stack, say, wait, result, save, round, sum, running, memory, window, t, kit, rooms, STATE }) {
  const here = new URL('.', import.meta.url).pathname;
  const engine = (more) => ({ NODE_OPTIONS: `--require=${here}tidy.cjs`, ...more });
  const ONE = { MALLOC_ARENA_MAX: '1' };
  const BACK = { ...ONE, MALLOC_TRIM_THRESHOLD_: '65536', MALLOC_MMAP_THRESHOLD_: '65536', MALLOC_TOP_PAD_: '0' };
  const THREADS = '--v8-pool-size=1';
  const WAYS = {
    today: {},
    'one helper thread': { NODE_OPTIONS: THREADS, UV_THREADPOOL_SIZE: '2' },
    'grows slowly': engine({ RULER_V8: '--heap-growing-percent=20' }),
    'without maglev': engine({ RULER_V8: '--no-maglev' }),
    'without both quick compilers': engine({ RULER_V8: '--no-maglev --no-sparkplug' }),
    'all of it': { ...BACK, RULER_V8: '--heap-growing-percent=20 --no-maglev --no-sparkplug', UV_THREADPOOL_SIZE: '2', NODE_OPTIONS: `--require=${here}tidy.cjs ${THREADS}` },
  };
  result.memoryWays = {};
  const spaces = (pid) => {
    // Where one process holds it: V8's own pages, what the C library keeps, and the program itself.
    try {
      const got = { heap: 0, anon: 0, program: 0, files: 0 };
      let kind = null;
      for (const line of fs.readFileSync(`/proc/${pid}/smaps`, 'utf8').split('\n')) {
        const head = /^[0-9a-f]+-[0-9a-f]+ (\S+) \S+ \S+ \S+\s*(.*)$/.exec(line);
        if (head) kind = head[2] === '[heap]' ? 'heap' : head[2] === '' || head[2].startsWith('[anon') ? 'anon' : /\/node$/.test(head[2]) ? 'program' : 'files';
        const pss = /^Pss:\s+(\d+)/.exec(line);
        if (pss && kind) got[kind] += Number(pss[1]);
      }
      return Object.fromEntries(Object.entries(got).map(([k, v]) => [k, round(v / 1024, 1)]));
    } catch (e) { return String(e.code ?? e); }
  };
  for (let go = 0; go < 3; go += 1)
    for (const [way, env] of Object.entries(WAYS)) {
      await stack(['stop']);
      await stack(['start', '--no-admin'], { RULER_ENV: JSON.stringify(env) });
      const procs = running();
      for (const room of rooms) { await t.page.goto(`${kit.PUBLIC}${room}`).catch(() => {}); await wait(2500); }
      await t.page.goto(`${kit.PUBLIC}/trade/futures`).catch(() => {});
      await wait(20_000);
      const seen = await window(procs, 30);
      const held = memory(procs);
      const total = round(sum(Object.fromEntries(Object.entries(held).map(([n, m]) => [n, m.pssMb]))), 0);
      const row = { total, cpu: seen.totalCpuMsPerMinute, heard: seen.marketMbPerMinute, held: Object.fromEntries(Object.entries(held).map(([n, m]) => [n, m.pssMb])) };
      (result.memoryWays[way] ??= []).push(row);
      say(way.padEnd(26), JSON.stringify(row));
      if (go === 0) for (const name of ['trade', 'edge', 'test-venue', 'shared host', 'customer']) if (procs.get(name)) say('   ', name.padEnd(12), JSON.stringify(spaces(procs.get(name))));
      save();
    }
}
