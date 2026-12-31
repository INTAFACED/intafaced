// Puts one mistake on purpose into this throwaway copy, to see whether the tests find it.
import { readFileSync, writeFileSync } from 'node:fs';
const SRC = 'services/svc-trade/src/';
const PLANTS = {
  gate: [['route-inventory.ts', 'if (isChange && keys === undefined)', 'if (isChange && keys === null)']],
  revoke: [['venue/venue-bot-runtime.ts', "    assertInteractive(spec.principal, 'revoke_agent');\n", '']],
  update: [
    [
      'recurring/recurring-buys.ts',
      '      onlyThePersonLoosens(principal, isOver',
      '      onlyThePersonLoosens(principal, false && isOver',
    ],
  ],
  move: [['venue/protections.ts', 'compare(triggerPrice, from) < 0 : ', 'compare(triggerPrice, from) > 0 : ']],
  route: [
    [
      'algo/algo-rest.ts',
      "app.patch<{ Params: { id: string } }>('/api/v1/algo/orders/:id', privateWrite",
      "app.patch<{ Params: { id: string } }>('/api/v1/algo/orders/:id', letsKeys('trades', privateWrite)",
    ],
  ],
};
for (const [file, from, to] of PLANTS[process.argv[2]]) {
  const text = readFileSync(SRC + file, 'utf8');
  if (text.split(from).length !== 2) throw new Error(`${file}: not there once: ${from}`);
  writeFileSync(SRC + file, text.replace(from, to));
}
