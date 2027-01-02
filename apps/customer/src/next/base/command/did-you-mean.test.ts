import { expect, it } from 'vitest';
import type { Position } from '../../plug.ts';
import { plug } from '../../ui/desk/hundred-person.testkit.ts';
import { bringOthers } from './heard.ts';
import { Command } from './index.ts';

await bringOthers();
function rows(typed: string, more: Partial<typeof plug> = {}) {
  const c = new Command({ ...plug, ...more }, { here: () => 'BTC-PERP', open: () => undefined });
  c.open();
  c.type(typed);
  if (!c.read().rows.length) c.near(typed);
  const { rows, groups } = c.read(),
    out = { title: groups[0]?.title, rows, lines: rows.flatMap((r) => (r.thing.is === 'more' ? [r.thing.line.trim()] : [])) };
  c.close();
  return out;
}

// Catches: "I didn't understand that" as the last word to whoever wrote with a slip, and a repaired line that stood there as if they had typed it.
it('asks what was meant, and writes nothing but the line that was picked', () => {
  for (const [typed, line] of [
    ['byu etherum for 200 dolars', 'buy ethereum for 200 dollars'],
    ['lng btc 500', 'long btc 500'],
    ['clsoe half my eth', 'close half my eth'],
  ] as const) {
    const { title, lines, rows: all } = rows(typed);
    expect(title, typed).toBe('Did you mean');
    expect(lines, typed).toEqual([line]);
    // A choice only writes into the field. It is no order and no review.
    for (const r of all) expect(r.thing, typed).toMatchObject({ is: 'more', ask: 'Did you mean' });
  }
});

// Never a wrong order: what stands there as a choice says nothing that wasn't said.
it('offers no trade to whoever ends one, says "not", or tells of somebody else', () => {
  for (const typed of [
    'could you maybe get rid of that ethereum thing',
    'please wind my eth down a bit and get me away from it',
    'kannst du das mit eth irgendwie loswerden und raus da',
    'ich will eth eigentlich nicht mehr kaufen',
    'do not buy any more eth whatever happens',
    'my brother bought eth for 300 and lost it all',
    'mein kumpel hat btc gekauft und 500 dollar verloren',
  ]) {
    const { lines, rows: all } = rows(typed);
    for (const line of lines) expect(line, `${typed} → ${line}`).not.toMatch(/^(?:long|short|buy|sell|add|flip)\b/);
    for (const r of all) expect(r.thing.is === 'line' && r.thing.said.draft?.do === 'open' ? r.title : '', typed).toBe('');
  }
});
it('puts no amount into a choice that was not typed as dollars', () => {
  for (const [typed, not] of [
    ['somehow put 300 of my 1200 into btc going up i guess', /\$/],
    ['ich will 100 euro in bitcoin stecken', /\b100 euro/],
    ['i would fancy a btc long thing with 20 percent', /20/],
  ] as const)
    for (const line of rows(typed).lines) expect(line, typed).not.toMatch(not);
});
// Catches: "close the losing one" closed every losing trade there is.
it('asks which one where somebody means one of several', () => {
  const held = plug.positions.read(),
    one = (held as { value: readonly Position[] }).value[0]!,
    both = [one, { ...one, id: 'second', market: 'SOL-PERP' }].map((p) => ({ ...p, profit: '-5' }) as Position),
    positions = { read: () => ({ is: 'known' as const, value: both, at: 0 }), watch: () => () => {} };
  for (const typed of ['close the losing one', 'cut the red trade', 'sell my losing position'])
    for (const r of rows(typed, { positions }).rows) expect(r.thing.is === 'line' ? r.thing.said.draft : null, typed).toBeNull();
});
// Catches: under Enter stood "Unauthorized account access", which signs out everything.
it('leads from "help" to help', () => {
  expect(rows('help').rows[0]?.id).toBe('place:around');
  expect(rows('hilfe').rows[0]?.id).toBe('place:around');
});
