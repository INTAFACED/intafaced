// What the beta's host does beside the app for the people it let in, for the people of a walk: their first dollars come into their own wallet, and
// what lands in Spending later goes there too. It is the beta's own round (tooling/beta/beta-invited.mjs), run as the beta runs it.
import { execFile } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { fail, units, wait } from './kit.mjs';

const app = (file) => import(pathToFileURL(path.resolve(file)).href);

export async function invited(root, { most = 60_000 } = {}) {
  const { GRANT, invitedPaths, recordInvited } = await app('tooling/beta/beta-invited.mjs');
  const { INVITED_EVERY_MS } = await app('tooling/beta/beta-host.mjs');
  const { viewerToken } = await app('tooling/beta/beta-front.mjs');
  const files = invitedPaths(root);
  const granted = () => {
    try {
      return JSON.parse(readFileSync(files.granted, 'utf8'));
    } catch (e) {
      return e.code === 'ENOENT' ? {} : fail(e.message);
    }
  };
  // On practice the round sends nothing to a test network outside, also where the walk's own prices stand.
  const env = { ...process.env, LOCAL_STACK_USER_VENUE: 'practice' };
  const args = [path.resolve('tooling/beta/beta-invited.mjs'), 'pass', '--root', root, '--checkout', process.cwd()];
  let last = Promise.resolve('');
  /** One round after the one that may be running, because that one may have looked already. Answers with what it said. */
  const round = (before = () => {}) =>
    (last = last.then(async () => {
      await before();
      return new Promise((ok) =>
        execFile(process.execPath, args, { env, timeout: 120_000 }, (e, out, err) => ok(`${out}${err}${e ? `\n${e.message}` : ''}`)),
      );
    }));
  const until = async (is, what, before) => {
    for (const end = performance.now() + most; ; await wait(500)) {
      const said = await round(before);
      if (Object.entries(granted()).some(is)) return;
      if (performance.now() > end) fail(`${what}: ${said.trim().slice(-600) || 'the round said nothing'}`);
    }
  };
  setInterval(round, INVITED_EVERY_MS);
  const invite = (email) => recordInvited(files.invited, viewerToken(email), new Date(), email);
  return {
    /** What somebody new is given, as the walk counts money. */
    first: units(GRANT.amount),
    invite,
    /** The beta looks again soon after somebody signed up. */
    wake: () => void setTimeout(round, 15_000),
    /** Until their first dollars lie in this wallet. */
    paid: (wallet) =>
      until(([, one]) => one.homeWallet === wallet.toLowerCase() && one.homeAt, 'the first dollars did not come into the own wallet'),
    /** Somebody who came before that: the same dollars lie in their Spending, and stay there. */
    async older(email) {
      const { gatePaths, listAccountsAndTiers } = await app('tooling/scripts/local-test-gates.mjs');
      const { users } = listAccountsAndTiers(JSON.parse(readFileSync(gatePaths().secrets, 'utf8')));
      const id = users.find((one) => one.email === email.toLowerCase())?.id ?? fail('nobody signed up with this address');
      const at = new Date().toISOString();
      await until(
        ([user, one]) => user === id && one.partnerInstance,
        'the older dollars did not come into Spending',
        () => {
          const all = granted();
          if (all[id]) return;
          writeFileSync(files.granted, JSON.stringify({ ...all, [id]: { token: viewerToken(email), ...GRANT, at, partnerAt: at } }), {
            mode: 0o600,
          });
          invite(email);
        },
      );
    },
  };
}
