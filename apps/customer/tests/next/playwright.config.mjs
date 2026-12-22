import base from '../real-app/real-app.playwright.config.mjs';

// The new front's own proofs, on the same local stack as the journeys: `pnpm local:stack` must be up with
// LOCAL_STACK_USER_VENUE=on. They run by hand, and no journey names them.
export default { ...base, testDir: '.', testMatch: '*.pw.mjs', expect: { timeout: 60_000 }, use: { ...base.use, trace: 'off' } };
