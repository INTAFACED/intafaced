// The walkers come from this machine's own network, which no list of countries knows.
import { readFileSync, writeFileSync } from 'node:fs';
import { ROOT, compose } from './stack.mjs';
const file = `${ROOT}/.env.d/countries/caller-country.conf`;
writeFileSync(file, readFileSync(file, 'utf8').replace(/\n\}\n$/, '\n  172.16.0.0/12 DE;\n}\n'));
compose(['restart', 'vendor-shell'], { quiet: true });
