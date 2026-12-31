// node hand.mjs run tooling/life/restart.js --branch <branch> --own-prices
const { live } = await import(`${process.cwd()}/tooling/life/life.mjs`);
const { faults } = await live({ t, kit, print, goes: 'restart' });
if (faults.length) throw new Error(`${faults.length} steps don't hold`);
