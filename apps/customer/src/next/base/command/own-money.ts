/**
 * "Move money to my wallet" is a withdrawal. Read as a trade it asked "What about MOVE?", because a coin is called that. Said without an amount it goes on as
 * the words that open the form, and said with one as the line that the review is made from: the amount stays as it was typed. Only where the whole line says
 * that and nothing else: one word more and it stays as it is.
 */
const ASK = String.raw`^(?:(?:please|can you|i want to|i(?:'|’)?d like to|help me)\s+)*`;
const PUT = String.raw`(?:move|send|transfer|take|get|bring|put|pull|pay)`;
const CASH = String.raw`(?:some\s+|more\s+)?(?:of\s+)?(?:my\s+|the\s+)?(?:money|cash|dollars|funds)`;
const FROM = String.raw`(?:\s+(?:out\s+of|from)\s+(?:my\s+)?(?:trading|futures)(?:\s+account)?)?`;
const HOME = String.raw`(?:back\s+)?(?:in)?to\s+(?:my|the)\s+(?:own\s+)?wallet`;
const IN = String.raw`(?:back\s+)?(?:in|(?:in)?to\s+(?:(?:my|the)\s+)?trading(?:\s+account)?)`;
const line = (...parts: string[]): RegExp => new RegExp(`${ASK}${parts.join('')}\\s*[.!]?$`, 'i');

const OUT = [line(PUT, String.raw`\s+`, CASH, FROM, String.raw`\s+`, HOME), line(PUT, String.raw`\s+`, CASH, String.raw`\s+out`)];
const INTO = line(PUT, String.raw`\s+`, CASH, String.raw`\s+`, IN);
const MUCH = line(
  PUT,
  String.raw`\s+(all|everything|\$?\d+(?:[.,]\d+)*)(?:\s+(?:of\s+)?(?:my\s+)?(?:usdc|money|cash|dollars|funds))?`,
  FROM,
  String.raw`\s+`,
  HOME,
);

export function ownMoney(typed: string): string {
  const text = typed.trim();
  if (OUT.some((one) => one.test(text))) return 'take money out';
  if (INTO.test(text)) return 'deposit';
  const much = MUCH.exec(text)?.[1];
  return much ? `move ${much} to my wallet` : typed;
}
