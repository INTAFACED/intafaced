import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { loadConfigFromFile } from 'vite';

const root = fileURLToPath(new URL('.', import.meta.url));

test('vite.config.ts passes no PostCSS plugins inline', async () => {
  const loaded = await loadConfigFromFile(
    { command: 'build', mode: 'production' },
    fileURLToPath(new URL('./vite.config.ts', import.meta.url)),
    root,
  );
  assert.ok(
    loaded?.config.css?.postcss === undefined,
    'vite.config.ts passes css.postcss inline; load the PostCSS plugins from postcss.config.mjs',
  );
});
