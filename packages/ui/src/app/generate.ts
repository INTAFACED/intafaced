import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { formattedAppCss } from './format.js';

const target = fileURLToPath(new URL('./app.css', import.meta.url));
writeFileSync(target, await formattedAppCss(target));
process.stdout.write(`wrote ${target}\n`);
