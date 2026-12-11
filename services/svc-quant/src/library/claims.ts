const FIGURE = /(\d+(?:[.,]\d+)?\s*(?:%|percent\b|per\s*cent\b|x\b|times\b|fold\b))/i;
const RETURN_WORD =
  /\b(return(?:s|ed|ing)?|profit(?:s|able)?|gain(?:s|ed)?|yield(?:s)?|earn(?:s|ed|ing)?|make(?:s)?|made|roi|apy|apr|cagr|growth|grow(?:s)?|doubl(?:e|es|ed)|annual(?:ly|ised|ized)?|yearly|monthly|weekly|daily|a\s+(?:year|month|week|day)|per\s+(?:year|annum|month|week|day))\b/i;
const SAFETY =
  /\b(guarantee(?:d|s)?|risk[-\s]?free|no[-\s]risk|can(?:not|'t|’t)\s+lose|never\s+lose(?:s)?|sure[-\s]?fire|always\s+(?:wins?|profits?))\b/i;

function sentencesOf(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((piece) => piece.trim())
    .filter(Boolean);
}

export function performanceClaims(text: string): string[] {
  return sentencesOf(text).filter((sentence) => (FIGURE.test(sentence) && RETURN_WORD.test(sentence)) || SAFETY.test(sentence));
}
