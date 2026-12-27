// Bets, tried side by side on one machine before anybody builds them: a larger nursery, a store of compiled code, one file for each service.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/** Bytes a process has taken in from outside this machine, so that a busy minute of the market counts as one. */
export function heardMb(pids) {
  const said = spawnSync('sudo', ['ss', '-tnpi', 'state', 'established'], { encoding: 'utf8' }).stdout.split('\n');
  let bytes = 0;
  said.forEach((line, i) => {
    const mine = pids.some((pid) => line.includes(`pid=${pid},`));
    if (!mine || /\s127\.0\.0\.1:\d+\s+127\.0\.0\.1:/.test(line)) return;
    bytes += Number(/bytes_received:(\d+)/.exec(said[i + 1] ?? '')?.[1] ?? 0);
  });
  return bytes / 1e6;
}

export async function trials(k) {
  const { OUT, REPO, PORTS, STATE, app, say, wait, at, round, result, save, procs, t, kit, fresh, cpuMs, memoryMb, howItRuns, startAlone, stopAlone } = k;
  const withOptions = (how, more, env = {}) => ({
    ...how,
    env: { ...how.env, ...env, NODE_OPTIONS: `${(how.env.NODE_OPTIONS ?? '').replace(/--max-semi-space-size=\S+/, '')} ${more}`.trim() },
  });
  const nodes = [...procs].filter(([name]) => fs.existsSync(`services/svc-${name}/dist/index.js`));

  // --- the nursery ---------------------------------------------------------------------------------------------------------------
  result.nursery = {};
  for (const [name, desk] of process.env.RULER_MODE === 'try' ? [] : [
    ['test-venue', false],
    ['trade', true],
  ]) {
    const how = howItRuns(procs.get(name));
    say(`\n== ${name}: its nursery, ${desk ? 'one desk open' : 'nobody there'}; it runs with ${how.env.NODE_OPTIONS}`);
    const rows = {};
    for (let go = 0; go < 3; go++)
      for (const mb of [2, 4, 8, 16, 32]) {
        await stopAlone(procs.get(name));
        const now = await startAlone(name, withOptions(how, `--max-semi-space-size=${mb}`));
        procs.set(name, now.pid);
        if (desk) {
          await t.page.goto(`${kit.PUBLIC}/trade/futures`);
          await t.settle();
        }
        await wait(desk ? 6000 : 12_000);
        const [cpu, mbIn, from] = [cpuMs(now.pid), heardMb([now.pid]), Date.now()];
        await wait(30_000);
        const minutes = (Date.now() - from) / 60_000;
        const ms = (cpuMs(now.pid) - cpu) / minutes;
        const heard = (heardMb([now.pid]) - mbIn) / minutes;
        (rows[mb] ??= []).push({ ms: round(ms, 0), heard: round(heard), perMb: round(ms / heard, 0), ...memoryMb(now.pid) });
      }
    if (desk) await t.page.goto('about:blank');
    for (const [mb, all] of Object.entries(rows))
      say(
        `${String(mb).padStart(3)} MB  cpu ms/min ${all.map((r) => r.ms).join(' ')}  heard MB/min ${all.map((r) => r.heard).join(' ')}  cpu/MB ${all.map((r) => r.perMb).join(' ')}  memory MB ${all.map((r) => r.pssMb).join(' ')}`,
      );
    result.nursery[name] = rows;
    save();
  }

  // --- the start -----------------------------------------------------------------------------------------------------------------
  const { resolveEsbuild } = await app('tooling/scripts/fast-emit-ts.mjs');
  const esbuild = resolveEsbuild(REPO);
  const out = path.join(REPO, 'bundle-trial');
  const own = {
    name: 'own-address',
    setup(build) {
      build.onLoad({ filter: /\.(js|mjs)$/ }, ({ path: file }) => {
        const text = fs.readFileSync(file, 'utf8');
        if (!text.includes('import.meta.')) return null;
        const here = JSON.stringify(pathToFileURL(file).href);
        return {
          contents: text
            .replaceAll('import.meta.url', here)
            .replaceAll('import.meta.dirname', JSON.stringify(path.dirname(file)))
            .replaceAll('import.meta.filename', JSON.stringify(file)),
          loader: 'js',
        };
      });
    },
  };
  // A package with a compiled part for this machine stays where it is, and is loaded from there.
  const native = {
    name: 'native-stays',
    setup(build) {
      build.onResolve({ filter: /^[^./]/ }, async ({ path: id, resolveDir, kind, pluginData }) => {
        if (pluginData === 'asked' || id.startsWith('node:')) return null;
        const at = await build.resolve(id, { resolveDir, kind, pluginData: 'asked' });
        if (at.errors.length || !at.path.includes('/node_modules/')) return null;
        const root = /^.*\/node_modules\/(?:@[^/]+\/)?[^/]+/.exec(at.path)?.[0];
        const says = root ? fs.readFileSync(path.join(root, 'package.json'), 'utf8') : '';
        return /"napi"|"gypfile"|node-gyp|"binary"\s*:/.test(says) ? { path: at.path, external: true } : null;
      });
    },
  };
  const from = Date.now();
  const made = await esbuild.build({
    entryPoints: Object.fromEntries(nodes.map(([name]) => [name, `services/svc-${name}/dist/index.js`])),
    outdir: out,
    outExtension: { '.js': '.mjs' },
    bundle: true,
    splitting: true,
    format: 'esm',
    platform: 'node',
    target: 'node22',
    minifySyntax: true,
    treeShaking: true,
    metafile: true,
    logLevel: 'silent',
    external: ['pg-native', 'bufferutil', 'utf-8-validate'],
    banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
    plugins: [own, native],
  });
  const files = fs.readdirSync(out);
  say(`\n== one bundle for all: ${files.length} files, ${round(files.reduce((s, f) => s + fs.statSync(path.join(out, f)).size, 0) / 1e6)} MB, made in ${Date.now() - from} ms`);
  const heavy = new Map();
  for (const o of Object.values(made.metafile.outputs))
    for (const [file, { bytesInOutput }] of Object.entries(o.inputs)) {
      const at = file.lastIndexOf('node_modules/');
      const parts = (at < 0 ? file : file.slice(at + 13)).split('/');
      const pack = at < 0 ? parts.slice(0, 2).join('/') : parts[0].startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
      heavy.set(pack, (heavy.get(pack) ?? 0) + bytesInOutput);
    }
  say([...heavy].sort((a, b) => b[1] - a[1]).slice(0, 30).map(([p, b]) => `${round(b / 1024, 0)} KB ${p}`).join(', '));

  result.startTrials = {};
  const store = path.join(STATE, 'compiled-trial');
  for (const [name, pid] of nodes) {
    const how = howItRuns(pid);
    await stopAlone(pid);
    const bundled = { ...how, argv: [how.argv[0], path.join(out, `${name}.mjs`)] };
    const kept = (h, sub) => ({ ...h, env: { ...h.env, NODE_COMPILE_CACHE: path.join(store, sub) } });
    const ways = { today: how, store: kept(how, 'files'), bundle: bundled, 'bundle+store': kept(bundled, 'bundle') };
    const rows = {};
    for (const h of [ways.store, ways['bundle+store']])
      for (let i = 0; i < 2; i++) {
        const now = await startAlone(name, h).catch((e) => say(`${name}: ${kit.why(e)}`));
        if (now) (await wait(300), await stopAlone(now.pid));
      }
    for (let go = 0; go < 4; go++)
      for (const [way, h] of Object.entries(ways)) {
        try {
          const now = await startAlone(name, h);
          await wait(go === 3 ? 5000 : 200);
          (rows[way] ??= []).push({ ms: now.ms, cpu: now.cpu, ...(go === 3 ? memoryMb(now.pid) : {}) });
          await stopAlone(now.pid);
        } catch (e) {
          (rows[way] ??= []).push({ failed: kit.why(e) });
        }
      }
    result.startTrials[name] = rows;
    for (const [way, all] of Object.entries(rows))
      say(
        `${name.padEnd(10)} ${way.padEnd(13)} ms ${all.map((r) => r.ms ?? r.failed).join(' ')}  cpu ${all.map((r) => r.cpu).join(' ')}  memory ${all.at(-1).pssMb}`,
      );
    if (Object.values(rows).some((all) => all.some((r) => r.failed))) {
      const log = fs.readFileSync(path.join(STATE, 'logs', `${name}.log`), 'utf8').split('\n').filter((l) => /Error|error/.test(l) && !l.startsWith('{'));
      say(log.slice(-6).join('\n').slice(0, 1500));
    }
    save();
  }
}
