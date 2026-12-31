// node hand.mjs run tooling/life/twice-second.js --branch <branch> --own-prices
/* global t, kit */
const { live } = await import(`${process.cwd()}/tooling/life/life.mjs`);
const { faults } = await live({ t, kit, print, goes: 'twice', bad: 'second' });
if (faults.length) throw new Error(`${faults.length} steps don't hold`);
