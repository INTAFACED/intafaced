// Temporary: one warm vitest that runs the named files with one decision turned.
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const ROOT = process.env.PM_ROOT,
  APP = process.cwd();
const { createVitest } = await import(pathToFileURL(createRequire(join(APP, 'package.json')).resolve('vitest/node')).href);
const v = await createVitest('test', { root: APP, watch: false, maxWorkers: 1, reporters: [{}], bail: 0 }, {});
await v.standalone?.();
const project = v.projects[0];
process.on('message', async (m) => {
  writeFileSync(process.env.PM_SWITCH, `${m.i} ${m.way}`);
  try {
    const r = await v.runTestSpecifications(
      m.files.map((f) => project.createSpecification(join(ROOT, f))),
      false,
    );
    const failed = [];
    for (const mod of r.testModules) {
      const file = mod.moduleId.slice(ROOT.length + 1);
      let n = 0;
      for (const t of mod.children.allTests())
        if (t.result().state === 'failed') {
          n++;
          failed.push([file, t.fullName, String(t.result().errors?.[0]?.message ?? '').slice(0, 160)]);
        }
      if (!n && mod.state() === 'failed') failed.push([file, '', String(mod.errors()?.[0]?.message ?? '').slice(0, 160)]);
    }
    process.send({ failed, ran: r.testModules.length, errs: r.unhandledErrors.length });
  } catch (e) {
    process.send({ error: String(e?.stack ?? e).slice(0, 600) });
  }
});
process.send({ up: true });
