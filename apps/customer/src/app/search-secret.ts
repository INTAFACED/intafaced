/**
 * An address, a key or a seed phrase, as far as it can be told by its shape. What it finds stays in the box: it is never asked of the help
 * search and never kept. It finds an address from its first sign on, because a search goes out while a person is still typing.
 */
const HEX_BEGUN = /(?:^|[^a-z0-9])0x[0-9a-f]/i;
const LONG_HEX = /(?:^|[^a-z0-9])[0-9a-f]{32,}(?![a-z0-9])/i;
const LONG_BASE58 = /[1-9A-HJ-NP-Za-km-z]{43,}/;
const SEED_WORDS_IN_A_ROW = 5;
const SEED_WORD = /^[a-z]{3,8}$/;
/** Words people ask help with. None of them is in the list seed phrases are drawn from; a test holds that. */
const NEVER_IN_A_SEED = new Set(
  'how the and for not does don can’t cannot are was were has had did didn your our their with from onto out yet why who which whose deposits withdraw withdrew withdrawal money wallet login signin password email bank fees orders trades trading futures leverage stop buy send sent received cards tax crypto bitcoin btc eth usdc usdt sol'.split(
    ' ',
  ),
);

export function looksSecret(text: string): boolean {
  if (HEX_BEGUN.test(text) || LONG_HEX.test(text) || LONG_BASE58.test(text)) return true;
  let run = 0;
  for (const word of text.toLowerCase().split(/[^a-z’']+/)) {
    if (!word) continue;
    run = SEED_WORD.test(word) && !NEVER_IN_A_SEED.has(word) ? run + 1 : 0;
    if (run >= SEED_WORDS_IN_A_ROW) return true;
  }
  return false;
}
