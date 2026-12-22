import assert from 'node:assert/strict';
import test from 'node:test';
import { toolCommand } from './tool-spawn.mjs';

// Catches: the pre-push hook failing with ENOENT on Windows, where node_modules/.bin holds only .cmd shims (#16310), or cmd eating a turbo filter's ^; no Windows runner checks it.
test('on Windows a node_modules/.bin tool and pnpm run as their .cmd shims through a shell, args quoted for cmd', () => {
  assert.deepEqual(toolCommand('node_modules/.bin/vitest', ['run', 'src/a b.test.ts', '--x=1'], 'win32'), {
    file: 'node_modules\\.bin\\vitest.cmd',
    args: ['run', '"src/a b.test.ts"', '--x=1'],
    shell: true,
    detached: false,
  });
  assert.deepEqual(toolCommand('pnpm', ['turbo', 'run', 'build', '--filter=@intafaced/ui^...'], 'win32'), {
    file: 'pnpm.cmd',
    args: ['turbo', 'run', 'build', '"--filter=@intafaced/ui^..."'],
    shell: true,
    detached: false,
  });
});

// Catches: the Windows shim path leaking into Linux and macOS pushes, which would lose the process group the timeout stops.
test('node itself, and every command off Windows, is spawned as written', () => {
  assert.deepEqual(toolCommand('node', ['--test', 'a.test.mjs'], 'win32'), {
    file: 'node',
    args: ['--test', 'a.test.mjs'],
    shell: false,
    detached: false,
  });
  for (const bin of ['node_modules/.bin/vitest', 'pnpm', 'node'])
    assert.deepEqual(toolCommand(bin, ['x y'], 'linux'), { file: bin, args: ['x y'], shell: false, detached: true });
});
