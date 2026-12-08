// garden/no-hand-venue-answer: the venue desks' render tests take the venue's answers (an account's balances, positions and
// open orders) from its recorded answers played through the real adapter (`recordedVenueAccount`,
// apps/customer/src/shared/recorded-venue.testkit.ts), never from objects written by hand. A hand-written
// answer names what the test's author thought the venue says: the perp desk's test named the perp account's balance
// `USDC` while Hyperliquid names it `USDC-PERP`, so the test passed while every funded tester's ticket read zero free
// margin (INTAFACED/intafaced#12936).
// Counted, in a render test (`.tsx`) under apps/customer/src/features/trade/screen/{perps,futures,desk}/: an object literal
// with the venue's balance keys (`asset`, `free`, `total`), position keys (`side`, `entryPrice`) or order key
// (`venueOrderId`). A recorded row varied with a spread (`{ ...venue.positions[0], size: '1' }`) keeps the venue's names
// and is not counted. The copies on main are each file's ceiling, so they only go down; a file the change adds starts at
// zero (tooling/ci/lint-ratchet.mjs, tooling/lint/ratchet.json failInAddedFiles).
// The desk in both its homes while its screen moves into its feature (tooling/shape/feature-folders.mjs).
const DESK_TEST =
  /(?:^|\/)apps\/customer\/src\/(?:features\/trade\/screen|features\/trade\/screen)\/(?:perps|futures|desk)\/(?:.+\/)?[^/]+\.test\.tsx$/u;

const SHAPES = [
  { kind: 'balance', keys: ['asset', 'free', 'total'] },
  { kind: 'position', keys: ['side', 'entryPrice'] },
  { kind: 'order', keys: ['venueOrderId'] },
];

const FIX =
  "take it from the venue's recorded answers: `await recordedVenueAccount(<recorded run>, { afterWrites })` " +
  '(apps/customer/src/shared/recorded-venue.testkit.ts) gives the markets, balances, positions and open ' +
  "orders the real adapter reads from them; vary a recorded row with a spread, never write the venue's answer by hand";

/** The names of an object literal's own plain keys (`a: 1`, `'a': 1`, `a`), spreads and computed keys left out. */
function keysOf(node) {
  const keys = new Set();
  for (const p of node.properties ?? []) {
    if (p.type !== 'Property' || p.computed) continue;
    if (p.key?.type === 'Identifier') keys.add(p.key.name);
    else if (p.key?.type === 'Literal' && typeof p.key.value === 'string') keys.add(p.key.value);
  }
  return keys;
}

const noHandVenueAnswer = {
  meta: {
    type: 'problem',
    docs: { description: "A venue desk's render test takes the venue's balances, positions and orders from its recorded answers." },
  },
  create(context) {
    const file = String(context.filename ?? context.getFilename())
      .split('\\')
      .join('/');
    if (!DESK_TEST.test(file)) return {};
    return {
      ObjectExpression(node) {
        const keys = keysOf(node);
        const shape = SHAPES.find((s) => s.keys.every((k) => keys.has(k)));
        if (!shape) return;
        context.report({ node, message: `a hand-written venue ${shape.kind}: ${FIX}` });
      },
    };
  },
};

export const handVenueAnswerRules = { 'no-hand-venue-answer': noHandVenueAnswer };
