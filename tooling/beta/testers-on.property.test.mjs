import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import fc from 'fast-check';
import { betaPaths, testersOn } from './beta-host.mjs';
import { AGENTS_INVITE_PREFIX, INVITED_RECENT_MS, agentsInvite } from './beta-invited.mjs';

const NOW = Date.parse('2026-12-06T00:32:00Z');
const hex10 = fc.stringMatching(/^[0-9a-f]{10}$/);
const word = fc.stringMatching(/^[a-z0-9]{1,8}$/);
// A person's invite token (name-…-hex) and an agents' walk or ready check's (zenyoda…-hex), both as TOKEN_RE takes them.
const person = fc
  .tuple(fc.constantFrom('alice', 'bob', 'phantom', 'tester', 'nina'), fc.array(word, { maxLength: 2 }), hex10)
  .map(([name, rest, h]) => [name, ...rest, h].join('-'))
  .filter((t) => !agentsInvite(t));
const agent = fc
  .tuple(fc.constantFrom('', '33', '-service-walk', '-ready', '-owner-walk'), fc.array(word, { maxLength: 2 }), hex10)
  .map(([tail, rest, h]) => [`${AGENTS_INVITE_PREFIX}${tail}`, ...rest, h].join('-'));
// Minutes before NOW of a viewer's mailbox view and, perhaps, of their last request through the front: up to three days.
const ago = fc.integer({ min: 0, max: 3 * 24 * 60 });
const viewer = fc.record({ mailbox: ago, front: fc.option(ago, { nil: undefined }) });

// Catches: a count of testers that takes in the agents' own walks and ready checks (their zenyoda… invite), so an agent
// walk seen a minute ago holds main to the daily slot and fixes wait a day with no person on the beta. Types and lint
// can't tell one token from another, and the examples fix one or two tokens; this draws any mix of people and agents,
// seen on the mailbox or the front at any time in three days, and checks the count is the people seen in the last 24 hours.
test("the beta's testers are the people seen in the last 24 hours, never the agents' own walks", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'testers-on-'));
  let run = 0;
  try {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.tuple(fc.oneof(person, agent), viewer), { minLength: 1, maxLength: 12, selector: ([t]) => t }),
        (viewers) => {
          const paths = betaPaths(path.join(dir, String((run += 1))));
          fs.mkdirSync(path.dirname(paths.invited), { recursive: true });
          fs.mkdirSync(path.dirname(paths.seen), { recursive: true });
          const at = (min) => new Date(NOW - min * 60_000).toISOString();
          const tokens = Object.fromEntries(viewers.map(([t, v]) => [t, at(v.mailbox)]));
          const front = Object.fromEntries(viewers.filter(([, v]) => v.front !== undefined).map(([t, v]) => [t, at(v.front)]));
          fs.writeFileSync(paths.invited, JSON.stringify({ kind: 'intafaced-beta-invited', tokens }));
          fs.writeFileSync(paths.seen, JSON.stringify({ tokens: front }));
          const recent = (min) => min !== undefined && min * 60_000 <= INVITED_RECENT_MS;
          const people = viewers.filter(([t, v]) => !t.startsWith(AGENTS_INVITE_PREFIX) && (recent(v.mailbox) || recent(v.front)));
          assert.equal(testersOn(paths, NOW), people.length, `testers among ${JSON.stringify(viewers)}`);
        },
      ),
      { numRuns: 100, seed: Math.floor(Math.random() * 2 ** 31) },
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
