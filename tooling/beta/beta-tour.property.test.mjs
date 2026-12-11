import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fc from 'fast-check';
import { tourScript, viewerToken } from './beta-front.mjs';

// One browser on the tour: its own storage; each page load runs the tour's script on a page with no fields, and the
// chip's address is read back. Its Start over button is pressed through the chip, as a viewer presses it.
function browser(script) {
  const items = new Map();
  let nodes = {};
  const node = (id) => (nodes[id] ??= { textContent: '', onclick: null });
  const root = { innerHTML: '', getElementById: node };
  const window = vm.createContext({
    localStorage: { getItem: (k) => items.get(k) ?? null, setItem: (k, v) => items.set(k, String(v)) },
    document: { body: { appendChild() {} }, createElement: () => ({ attachShadow: () => root }), querySelectorAll: () => [] },
    crypto: globalThis.crypto,
    setInterval() {},
    fetch: () => ({ catch: () => ({ finally: () => {} }) }),
    location: { href: '' },
    addEventListener() {},
    Event: class {},
  });
  const page = () => {
    nodes = {};
    script.runInContext(window);
    return nodes.a.textContent;
  };
  return { page, again: () => nodes.again.onclick() };
}

// A viewer's tours: several browsers (a laptop, a phone, a second window), each loading pages and pressing Start over.
const walks = fc.record({
  email: fc.emailAddress(),
  browsers: fc.array(fc.array(fc.constantFrom('page', 'again'), { maxLength: 6 }), { minLength: 2, maxLength: 5 }),
});

// Catches: a tour address made from a counter or anything else every fresh browser shares, so a viewer's second browser
// or phone signs in as the first tour's account instead of walking a new tester's sign-up; the script is a string run in
// the page, so types and lint never read it, and example cases pin one browser and one fixed walk.
test('the tour: every new tour of a viewer, on any browser or by Start over, takes an address no earlier tour used', () => {
  fc.assert(
    fc.property(walks, ({ email, browsers }) => {
      const script = new vm.Script(tourScript(viewerToken(email)));
      const used = new Map();
      browsers.forEach((steps, b) => {
        const one = browser(script);
        let address = one.page();
        const take = () => {
          assert.ok(!used.has(address), `browser ${b} started a tour at ${address}, the address of ${used.get(address)}'s tour`);
          used.set(address, `browser ${b}`);
        };
        take();
        for (const step of steps) {
          if (step === 'page') {
            assert.equal(one.page(), address, 'a new page of the same tour keeps its address');
            continue;
          }
          one.again();
          address = one.page();
          take();
        }
      });
    }),
    { numRuns: 40, endOnFailure: true },
  );
});
