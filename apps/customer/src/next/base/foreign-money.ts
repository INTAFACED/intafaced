/** Money that isn't dollars, as somebody writes it behind a number. Every amount here is in dollars, and nobody converts one in silence. */
export const FOREIGN_WORDS =
  'euros?|eur|gbp|pounds?|sterling|quid|pfund|chf|(?:swiss|schweizer)\\s+francs?|francs?|franken|sfr|yen|jpy|aud|cad|nzd|sgd|hkd|idr|rupiah|rmb|cny|yuan|inr|rupees?|krw|won|brl|reais|mxn|pesos?|baht|thb|ringgit|myr|dirhams?|aed|riyal|sar|lira|rand|zar|krone[rn]?|kronor|forint|huf|zloty|złoty|shekels?|ils|twd|ntd|php|vnd|dong|rubles?|rub|koruna|czk|pln|sek|nok|dkk';
/** "100 euros", "€100", "50 canadian dollars": the whole amount, so that a form can leave it open instead of taking its number for dollars. */
const AMOUNT = new RegExp(
  `[€£¥₹₩]\\s*\\d+(?:\\.\\d+)?k?|\\b\\d+(?:\\.\\d+)?k?\\s*(?:[€£¥₹₩]|(?:${FOREIGN_WORDS}|(?:canadian|australian|aussie|singapore|hong\\s+kong|new\\s+zealand|kiwi)\\s+dollars?)\\b)`,
  'gi',
);
export const withoutForeign = (text: string): string => text.replace(AMOUNT, ' ').replace(/\s+/g, ' ').trim();
