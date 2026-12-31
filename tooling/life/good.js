// node hand.mjs run tooling/life/good.js --branch <branch> --own-prices
/* global t, kit */
const { live } = await import(`${process.cwd()}/tooling/life/life.mjs`);
const { faults } = await live({ t, kit, print });
if (faults.length) throw new Error(`${faults.length} steps don't hold`);
