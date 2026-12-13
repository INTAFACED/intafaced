const DESK_TEST = /(?:^|\/)apps\/customer\/src\/features\/trade\/screen\/(?:perps|futures|desk)\/(?:.+\/)?[^/]+\.test\.tsx$/u;

const SHAPES = [
  { kind: 'balance', keys: ['asset', 'free', 'total'] },
  { kind: 'position', keys: ['side', 'entryPrice'] },
  { kind: 'order', keys: ['venueOrderId'] },
];

const FIX =
  "take it from the venue's recorded answers: `await recordedVenueAccount(<recorded run>, { afterWrites })` " +
  '(apps/customer/src/shared/recorded-venue.testkit.ts) gives the markets, balances, positions and open ' +
  "orders the real adapter reads from them; vary a recorded row with a spread, never write the venue's answer by hand";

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
