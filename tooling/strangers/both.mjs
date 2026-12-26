import { spawnSync } from 'node:child_process';
for (const one of ['route-28.mjs'])
  spawnSync(process.execPath, [`tooling/strangers/${one}`, process.argv[2]], { stdio: 'inherit', timeout: 960_000 });
