import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from '@playwright/test';

test('measure: hand over the build', () => {
  execFileSync('tar', ['-czf', join(process.env.PERPS_FIT_SHOTS, 'dist.tgz'), '-C', join(tmpdir(), 'intafaced-perps-fit-dist'), '.']);
});
