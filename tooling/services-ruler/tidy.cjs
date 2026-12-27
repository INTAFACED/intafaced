// Loaded first in every server of a trial: settings of the engine that no start option takes, and one tidying after the start.
const v8 = require('node:v8');
if (require('node:worker_threads').isMainThread) {
  for (const flag of (process.env.RULER_V8 ?? '').split(' ').filter(Boolean)) v8.setFlagsFromString(flag);
  const at = Number(process.env.RULER_TIDY_MS ?? 0);
  if (at > 0) {
    v8.setFlagsFromString('--expose_gc');
    const gc = require('node:vm').runInNewContext('gc');
    const every = Number(process.env.RULER_TIDY_EVERY_MS ?? 0);
    setTimeout(() => { gc(); if (every > 0) setInterval(gc, every).unref(); }, at).unref();
  }
}
