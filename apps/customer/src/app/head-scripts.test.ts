import { expect, it } from 'vitest';
import { deskFrame, deskKeys } from '../../vite.config';

// Catches: a script for the page's head that is built under another name than the head calls it by. The head goes on without it, so nobody would see an error:
// only a first visit without its first picture, or a Ctrl K that nobody hears.
it.each([
  ['deskFrame', deskFrame],
  ['deskKeys', deskKeys],
])('builds %s as one plain script that gives the head that function', async (name, build) => {
  const script = await build();
  expect(script).not.toMatch(/^\s*(import|export)\b/m);
  expect(new Function(`${script}\nreturn typeof ${name};`)()).toBe('function');
});
