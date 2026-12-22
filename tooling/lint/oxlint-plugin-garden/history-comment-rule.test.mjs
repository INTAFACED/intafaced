import { test } from 'node:test';
import assert from 'node:assert/strict';
import { citesPrivateRecord } from './history-comment-rule.js';

// Catches: the rule missing a private record, or refusing the `Catches: ... (#<bug>)` line docs/agents/testing.md asks for; types read no comment
test('a comment citing a private record is a finding; a bug number, a code span and a directive are not', () => {
  for (const text of [' At launch we hold no customer money (OWNER 226). ', ' Steps live in project-state operation-zero. '])
    assert.equal(citesPrivateRecord(text), true, text);
  for (const text of [
    ' Catches: a fee charged twice (#16250); types miss it ',
    ' Matches `project-state` in the reply. ',
    ' oxlint-disable-next-line garden/no-double-cast -- the vendor type is wrong (project-state#5555) ',
  ])
    assert.equal(citesPrivateRecord(text), false, text);
});
