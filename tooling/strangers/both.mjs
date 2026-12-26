import { spawnSync } from 'node:child_process';
for (const one of ['route-28.mjs', 'stands-ahead.mjs']) spawnSync(process.execPath, [`tooling/strangers/${one}`, process.argv[2]], { stdio: 'inherit', timeout: 420_000 });
