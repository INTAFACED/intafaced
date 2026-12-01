/**
 * The one way the console ends a sentence that ends in words it did not write (a service's refusal, a parser's issue):
 * add a full stop only when the words do not already end one, so a line never reads 'svc-ops did not answer..'.
 */
export function endSentence(words: string): string {
  const trimmed = words.trimEnd();
  return /[.!?…]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}
