// node hand.mjs run tooling/life/lost-second.js --branch <branch> --own-prices
/* global t, kit */
const { live } = await import(`${process.cwd()}/tooling/life/life.mjs`);
const { faults } = await live({ t, kit, print, goes: 'lost', bad: 'second' });
if (faults.length) throw new Error(`${faults.length} steps don't hold`);
