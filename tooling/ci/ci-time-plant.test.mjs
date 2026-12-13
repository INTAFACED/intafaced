import { test } from 'node:test';

test('a planted slow tooling test: 150 s more of the gates work (project-state#4696, never merged)', async () => {
  await new Promise((done) => setTimeout(done, 150_000));
});
