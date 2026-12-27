// Loaded first in every server of the set: on a signal it writes what its memory holds.
const dir = process.env.RULER_HEAP_DIR;
if (dir && !process.env.RULER_HEAP_OFF && require('node:worker_threads').isMainThread) {
  const v8 = require('node:v8');
  const fs = require('node:fs');
  process.on('SIGUSR2', () => {
    const name = `${dir}/${process.pid}`;
    const before = process.memoryUsage();
    v8.writeHeapSnapshot(`${name}.heapsnapshot`);
    fs.writeFileSync(`${name}.json`, JSON.stringify({ argv: process.argv.slice(1, 3), before, after: process.memoryUsage(), heap: v8.getHeapStatistics(), code: v8.getHeapCodeStatistics(), spaces: v8.getHeapSpaceStatistics().map((s) => [s.space_name, s.space_size, s.space_used_size]) }));
  });
}
