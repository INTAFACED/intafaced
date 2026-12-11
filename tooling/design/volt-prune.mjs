#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { mainRef } from '../ci/lint-ratchet.mjs';
import { CEILINGS, ROOT, countTree, formatCeilings, lowered, readCeilings, renamesSince } from '../lint/kit-ceilings.mjs';

const ceilings = readCeilings();
const entries = (c) => Object.values(c).reduce((sum, files) => sum + Object.keys(files).length, 0);
const total = (c) => Object.values(c).reduce((sum, files) => sum + Object.values(files).reduce((a, b) => a + b, 0), 0);
const next = lowered(countTree(), ceilings, renamesSince(mainRef()));
writeFileSync(join(ROOT, CEILINGS), formatCeilings(next));
process.stdout.write(
  `${CEILINGS}: ${entries(ceilings)} -> ${entries(next)} entries, ${total(ceilings)} -> ${total(next)} findings allowed\n`,
);
