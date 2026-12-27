// What the practice exchange says of the real one in its first minutes, and which other server was turned away. heard-at-start.mjs <logs>
import fs from 'node:fs';
import path from 'node:path';
const dir = process.argv[2];
for (const file of fs.readdirSync(dir).sort()) {
  const lines = fs.readFileSync(path.join(dir, file), 'utf8').split('\n');
  const away = lines.filter((l) => /\b429\b|rate.?limit|too many/i.test(l));
  console.log(`LOG ${file}: ${lines.length} lines, ${away.length} of a question turned away`);
  if (file.startsWith('test-venue')) for (const l of lines.filter((l) => /"msg":"practice\./.test(l)).slice(0, 30)) console.log('  ', l.slice(0, 1200));
  else for (const l of away.slice(0, 5)) console.log('  ', l.replace(/0x[0-9a-fA-F]{8,}/g, '0x…').slice(0, 300));
}
