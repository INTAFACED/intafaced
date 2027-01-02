// A program of somebody else's that a real server starts is named by its exact content, so that another one under the same name never
// gets in with our next build.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { NEVER } from './stack.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const { parse } = createRequire(import.meta.url)('yaml');
const read = (file) => readFileSync(join(ROOT, file), 'utf8');
const EXACT = /@sha256:[0-9a-f]{64}$/;

test('every image a real server starts or builds on is named by its exact content', () => {
  // What compose alone understands (`!reset`, `!override`) changes no image.
  const servicesOf = (file) =>
    Object.entries(parse(read(file).replace(/!(reset|override)\b/g, ''), { merge: true, maxAliasCount: -1 }).services);
  const all = ['docker-compose.yml', 'docker-compose.apps.yml', 'tooling/host/host.yml'].flatMap(servicesOf);
  const builds = new Map(all.filter(([, one]) => one.build && one.image).map(([, one]) => [one.image, one.build]));
  const own = new Set(all.filter(([, one]) => one.build).map(([name]) => name));
  const loose = [];
  const files = new Set();
  for (const [name, { image, profiles }] of all) {
    if (NEVER.has(name) || profiles?.includes('beta') || !image) continue;
    const build = builds.get(image);
    if (build) files.add(join(build.context, build.dockerfile));
    else if (!EXACT.test(image) && !own.has(name)) loose.push(`${name}: ${image}`);
  }
  for (const file of files) {
    const stages = new Set();
    for (const [, from, , as] of read(file).matchAll(/^FROM (\S+)( AS (\S+))?$/gm)) {
      if (!stages.has(from) && !EXACT.test(from)) loose.push(`${file}: ${from}`);
      stages.add(as);
    }
  }
  assert.ok(files.size >= 6, [...files].join(' '));
  assert.deepEqual(loose, []);
  // The console's build holds keys of its own, and they stay with the console.
  const [, services] = /^FROM base AS runtime$([^]*?)^FROM /m.exec(read('Dockerfile'));
  assert.match(read('Dockerfile').split(services)[0], /^RUN mv apps\/admin\/\.next \/console$/m);
  assert.doesNotMatch(services, /\/console/);
  // Somebody else's package that runs a program while it is installed would run it in our build.
  assert.match(read('Dockerfile'), /^RUN pnpm install --frozen-lockfile --ignore-scripts$/m);
  assert.match(JSON.parse(read('package.json')).packageManager, /^pnpm@[\d.]+\+sha512\.[0-9a-f]{128}$/);
  // Node itself runs as root on the host, and comes out of the image that ours are built on.
  assert.match(read('tooling/host/begin.sh'), /docker create "\$\(sed -n 's\/\^FROM /);
});
