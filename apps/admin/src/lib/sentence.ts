export function endSentence(words: string): string {
  const trimmed = words.trimEnd();
  return /[.!?…]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}
