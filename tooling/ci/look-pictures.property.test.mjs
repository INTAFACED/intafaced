import test from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { pickViews } from './look-pictures.mjs';

// A reached view: a route at one width, and how many rows of its page the change moved (lookImages' changedSpan count).
const views = fc.uniqueArray(
  fc.record({
    route: fc.constantFrom('/agents/connect', '/bank/cards', '/charts', '/home', '/pay/send', '/trade/orders', '/trade/perps', '/z'),
    viewport: fc.constantFrom('computer', 'phone'),
    changed: fc.integer({ min: 1, max: 2000 }),
  }),
  { selector: (v) => `${v.route} ${v.viewport}`, maxLength: 16 },
);

// Catches: a pick that fills the slots by name or viewport instead of by rows moved, so the rooms a design change is
// about go unshown while near-identical rooms take the review's slots; types and lint pass either order, and the example
// cases pin a few fixed lists, not every mix of views and slot counts.
test('the look pictures show the most changed views: no view left out moved more rows than one shown', () => {
  fc.assert(
    fc.property(views, fc.nat({ max: 16 }), (all, slots) => {
      const picked = pickViews(all, slots);
      assert.equal(picked.length, Math.min(slots, all.length));
      const shown = new Set(picked);
      const least = Math.min(...picked.map((v) => v.changed));
      for (const v of all)
        if (!shown.has(v))
          assert.ok(v.changed <= least, `${v.route} (${v.viewport}) moved ${v.changed} rows and was left out for a view moving ${least}`);
    }),
  );
});
