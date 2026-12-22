import test from 'node:test';
import assert from 'node:assert/strict';
import { namingProblems } from './migration-check.mjs';

const now = Date.UTC(2026, 9, 23, 22, 0, 0);
const main = new Set(['20261020090000_start.sql', '20261021090000_b.sql']);
const check = (ups, onMain = main) => namingProblems([...ups, ...(onMain ?? [])].sort(), onMain, now).map((p) => p.file);

const cases = [
  ['a stamped migration passes', () => check(['20261023213000_c.sql']), []],
  ['one stamped before the newest on main still passes', () => check(['20261020100000_x.sql']), []],
  ['one that sorts before the starting schema fails', () => check(['20261019100000_x.sql']), ['20261019100000_x.sql']],
  ['a four-digit name fails', () => check(['0062_c.sql']), ['0062_c.sql']],
  ['a date that does not exist fails', () => check(['20261332000000_c.sql']), ['20261332000000_c.sql']],
  ['a stamp more than a day ahead fails', () => check(['20261025000000_c.sql']), ['20261025000000_c.sql']],
  ['an upper-case name fails', () => check(['20261023213000_Bad.sql']), ['20261023213000_Bad.sql']],
  ['the first file of a new service passes', () => check(['20261023213000_start.sql'], new Set()), []],
  ['main not fetched judges nothing', () => check(['0001_c.sql'], null), []],
];

for (const [name, got, want] of cases) {
  test(`migration naming: ${name}`, () => assert.deepEqual(got(), want));
}
