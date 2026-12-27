import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
const drop = () => execFileSync('sudo', ['sh', '-c', 'sync; echo 3 > /proc/sys/vm/drop_caches']);
const start = () => { const t = Date.now(); execFileSync('/usr/bin/google-chrome', ['--headless', '--disable-gpu', '--no-sandbox', '--dump-dom', 'about:blank'], { stdio: 'ignore', timeout: 40000 }); return Date.now() - t; };
const files = fs.readdirSync('/opt/google/chrome').map((f) => '/opt/google/chrome/' + f).filter((f) => fs.statSync(f).isFile() && fs.statSync(f).size > 1e6);
const pre = async (lanes) => { const t = Date.now(); const size = 1 << 22; const jobs = []; for (const f of files) for (let o = 0; o < fs.statSync(f).size; o += size) jobs.push([f, o]);
  await Promise.all(Array.from({ length: lanes }, async () => { const b = Buffer.alloc(size); while (jobs.length) { const [f, o] = jobs.shift(); const h = await fs.promises.open(f); await h.read(b, 0, size, o); await h.close(); } })); return Date.now() - t; };
console.log('MEASURE COLD files ' + files.map((f) => f.split('/').pop() + ' ' + Math.round(fs.statSync(f).size / 1e6)).join(', '));
const p = await pre(32); console.log(`MEASURE COLD fresh machine: read ahead ${p} + start ${start()} then ${start()}`);
