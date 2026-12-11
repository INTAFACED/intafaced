import assert from 'node:assert/strict';
import { test } from 'node:test';
import { changedSteps, steps, verdict } from './f2-survivors.mjs';

const file = (body3) => `const J = 'J-x-01';
test.describe.configure({ mode: 'default' });
test(\`\${J} #3 sees the locked item\`, async ({ page }) => {
${body3}
});
test(\`\${J} #4 sees the video\`, async ({ page }) => {
  await expect(page.getByText('video')).toBeVisible();
});
`;
const before = file("  await expect(page.getByText('This item is locked')).toBeVisible();");
const after = file("  await page.goto('/academy');");

test('a step test that changed, and has a plant, is replayed; an unchanged one and one with no plant are not', () => {
  assert.deepEqual(Object.keys(steps(before, 'J-x-01.pw.mjs')), ['J-x-01#3', 'J-x-01#4']);
  const plants = { 'J-x-01#3': 'a'.repeat(40), 'J-x-01#4': 'b'.repeat(40) };
  assert.deepEqual([...changedSteps({ 'J-x-01.pw.mjs': before }, { 'J-x-01.pw.mjs': after }, plants)], [['J-x-01#3', 'a'.repeat(40)]]);
  assert.equal(changedSteps({ 'J-x-01.pw.mjs': before }, { 'J-x-01.pw.mjs': after }, {}).size, 0);
});

test("a plant's run: the step's own test failing is caught, passing or skipped survived, an earlier failure unread", () => {
  const report = (...t) => ({ suites: [{ file: 'J-x-01.pw.mjs', specs: t.map(([title, status]) => ({ title, tests: [{ status }] })) }] });
  assert.equal(verdict('J-x-01#3', report(['J-x-01 #3 sees', 'unexpected'])).state, 'caught');
  assert.equal(verdict('J-x-01#3', report(['J-x-01 #2 a', 'expected'], ['J-x-01 #3 sees', 'expected'])).state, 'survived');
  assert.equal(verdict('J-x-01#3', report(['J-x-01 #3 sees', 'skipped'])).state, 'survived');
  assert.equal(verdict('J-x-01#3', report(['J-x-01 #2 a', 'unexpected'], ['J-x-01 #3 sees', 'skipped'])).state, 'unread');
  assert.equal(verdict('J-x-01#3', report(['J-x-01 #30 other', 'expected'])).state, 'unread');
  assert.equal(verdict('J-x-01#3', null).state, 'unread');
});
