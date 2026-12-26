// `NODE_OPTIONS='--import warm-start.mjs' node <entry>`: the process loads everything its entry imports, writes `<STACK_WARM_AT>.ready`, and
// runs the entry itself only once `<STACK_WARM_AT>.go` is there. So a new version loads while the old one still serves.
// `STACK_WARM_ALSO`: a module the entry asks for only when it runs. It is loaded beside the old version too.
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';

if (import.meta.url.endsWith('?wait')) {
  const at = process.env.STACK_WARM_AT;
  const starter = process.ppid;
  delete process.env.STACK_WARM_AT;
  delete process.env.STACK_WARM_ALSO;
  delete process.env.NODE_OPTIONS;
  fs.writeFileSync(`${at}.ready`, '');
  while (!fs.existsSync(`${at}.go`)) {
    // Whoever loaded it is gone, so nobody will ever let it in.
    if (process.ppid !== starter) process.exit(0);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
} else if (process.env.STACK_WARM_AT) {
  const entry = pathToFileURL(fs.realpathSync(process.argv[1])).href;
  const last = [process.env.STACK_WARM_ALSO, `${import.meta.url}?wait`].filter(Boolean);
  registerHooks({
    load(url, context, next) {
      const loaded = next(url, context);
      // A module's imports run in their order, all before its own first line: the wait goes in as the last one.
      return url === entry
        ? { ...loaded, source: `${loaded.source}\n${last.map((at) => `import ${JSON.stringify(at)};\n`).join('')}` }
        : loaded;
    },
  });
}
