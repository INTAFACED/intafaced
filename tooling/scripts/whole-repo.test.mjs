import assert from 'node:assert/strict';
import test from 'node:test';
import { onlyChanged, say } from './whole-repo.mjs';

const agent = { CLAUDECODE: '1' };

// Catches: GitHub's own run, or a person's, narrowed to the changed files, so that a required check passes without running its tests.
test('only an agent that names nothing gets just what its branch changed', () => {
  const narrow = (what, args = [], env = agent) => onlyChanged({ what, args, env });
  assert.equal(narrow('test', [], { ...agent, GITHUB_ACTIONS: 'true', CI: 'true' }), false);
  assert.equal(narrow('test', ['--continue', '--filter=...[origin/main]'], { GITHUB_ACTIONS: 'true' }), false);
  assert.equal(narrow('test', [], {}), false);
  assert.equal(narrow('test', ['--filter=@intafaced/db', '--', 'src/claim.test.ts']), false);
  assert.equal(narrow('typecheck', ['--filter', './apps/customer']), false);
  assert.equal(narrow('lint', ['apps/customer/src/next']), false);
  for (const args of [[], ['--continue'], ['--affected'], ['--filter=*'], ['--filter=./packages/*'], ['--filter=...[origin/main]']])
    assert.equal(narrow('test', args), true, args.join(' '));
  assert.equal(narrow('test', [], { T3CODE_THREAD_ID: 'x', CI: 'true' }), true);
  assert.equal(narrow('lint', ['--quiet', '.']), true);
});

test('it hands over the command that runs the rest on GitHub', () => {
  assert.match(say('test', 'fix/x'), /git push -u origin HEAD && gh workflow run ci\.yml --ref fix\/x\n/);
  assert.match(say('test', 'main'), /git switch -c <branch> && git push .* --ref <branch>\n/);
});
