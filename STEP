// node hand.mjs run tooling/life/restart-first.js --branch <branch> --own-prices
/* global t, kit */
const { live } = await import(`${process.cwd()}/tooling/life/life.mjs`);
const { faults } = await live({ t, kit, print, goes: 'restart', bad: 'first' });
if (faults.length) throw new Error(`${faults.length} steps don't hold`);
