import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LIST, TESTER_PREFIX, build, cssNames, merge, missing, namesIn, render } from './futures-selectors.mjs';

const checkedIn = () => JSON.parse(readFileSync(LIST, 'utf8'));
const has = (list, want) => list.entries.some((e) => Object.entries(want).every(([k, v]) => e[k] === v));

describe('futures-selectors: what one test file reads', () => {
  const src = `
    const SYMBOL = 'BTC-PERP';
    const ticket = (page) => page.getByRole('region', { name: 'Order ticket' });
    export async function go(page, side, buy) {
      await page.getByTestId('venue-positions').locator('tr[data-symbol]').first();
      await page.getByRole('button', { name: \`Exit orders \${SYMBOL}\`, exact: true }).click();
      page.getByRole('dialog', { name: \`Exit orders for \${SYMBOL}\` });
      page.getByRole('button', { name: buy ? 'Review long' : 'Review short' });
      page.getByRole('button', { name: /^(Open|Place) long/ });
      page.getByRole('button', { name: \`Open \${side}\` });
      page.getByRole('alertdialog');
      page.getByLabel('Take profit (optional)');
      page.getByText('Order filled');
      page.locator('#dk-reason-buy [data-testid="venue-outcome"], [data-testid^="protection-"]');
      await page.waitForFunction(() => document.querySelectorAll('[data-testid="venue-open-orders"] tbody tr').length);
      const headers = (await table.getByRole('columnheader').allInnerTexts()).map((h) => h.trim());
      const at = headers.indexOf('Realised PnL');
    }`;
  const got = namesIn(src);
  const list = { entries: merge({ f: got }) };

  it('reads test ids, from getByTestId and from selector strings', () => {
    for (const name of ['venue-positions', 'venue-outcome', 'venue-open-orders', '[^=protection-]'])
      expect(has(list, { kind: 'testid', name }), name).toBe(true);
  });
  it('reads role and name pairs, resolving the file constants in a template', () => {
    expect(has(list, { kind: 'role', role: 'button', name: 'Exit orders BTC-PERP' })).toBe(true);
    expect(has(list, { kind: 'role', role: 'dialog', name: 'Exit orders for BTC-PERP' })).toBe(true);
    expect(has(list, { kind: 'role', role: 'region', name: 'Order ticket' })).toBe(true);
    expect(has(list, { kind: 'role', role: 'alertdialog' })).toBe(true);
  });
  it('reads both sides of a choice, a regex as written and a parameter as a pattern', () => {
    expect(has(list, { role: 'button', name: 'Review long' })).toBe(true);
    expect(has(list, { role: 'button', name: 'Review short' })).toBe(true);
    expect(has(list, { role: 'button', name: '/^(Open|Place) long/' })).toBe(true);
    expect(has(list, { role: 'button', name: 'Open ${side}' })).toBe(true);
  });
  it('reads labels, texts, element ids and column headers', () => {
    expect(has(list, { kind: 'label', name: 'Take profit (optional)' })).toBe(true);
    expect(has(list, { kind: 'text', name: 'Order filled' })).toBe(true);
    expect(has(list, { kind: 'id', name: 'dk-reason-buy' })).toBe(true);
    expect(has(list, { kind: 'column', name: 'Realised PnL' })).toBe(true);
  });
  it('takes no id from inside an attribute value', () => {
    expect(cssNames('[data-testid="a#b"]')).toEqual([{ kind: 'testid', name: 'a#b' }]);
  });
});

describe('futures-selectors: the checked-in list', () => {
  it('is current: written from the tests as they are (run the script with --write after changing one)', async () => {
    const list = checkedIn();
    expect(await render(build({ projectState: null, previous: list }))).toBe(readFileSync(LIST, 'utf8'));
  });

  it('holds the names the futures desk and the tester walk read', () => {
    const list = checkedIn();
    for (const name of ['venue-positions', 'protection-outcome', 'protection-move'])
      expect(has(list, { kind: 'testid', name }), name).toBe(true);
    for (const [role, name] of [
      ['textbox', 'Size (BTC)'],
      ['button', 'Review long'],
      ['button', 'Open long'],
      ['textbox', 'Take profit (optional)'],
      ['button', 'Exit orders BTC-PERP'],
      ['dialog', 'Exit orders for BTC-PERP'],
    ])
      expect(has(list, { kind: 'role', role, name }), `${role} ${name}`).toBe(true);
    expect(list.sources).toContain(`${TESTER_PREFIX}tooling/beta/tester.mjs`);
    expect(list.entries.some((e) => e.from.includes(`${TESTER_PREFIX}tooling/beta/tester.mjs`))).toBe(true);
  });

  it('fails when a known id is missing (a planted fault)', async () => {
    const list = checkedIn();
    const planted = { ...list, entries: list.entries.filter((e) => !(e.kind === 'testid' && e.name === 'venue-positions')) };
    expect(missing(list, planted)).toEqual([expect.objectContaining({ kind: 'testid', name: 'venue-positions' })]);
    // The tester walk's own entries are kept from the list when the factory repo is absent, so a planted list cannot
    // pass the staleness check either: the journeys still read venue-positions.
    expect(await render(build({ projectState: null, previous: planted }))).not.toBe(await render(planted));
  });
});
