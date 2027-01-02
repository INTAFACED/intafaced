/**
 * The names that people typed: of a shop, a person, a group or a card, and their notes. "Late Opening" is a shop, and only its name says so, so whoever says
 * the app in another language has to know them (`next/speech/app/says.ts`). They are noted where every answer of our services arrives, and nowhere else.
 */

/** Which answers bring such names, and under which keys. Names that are ours, such as the one of a product, aren't among them. */
const BRINGS: readonly (readonly [of: RegExp, keys: ReadonlySet<string>])[] = [
  [
    /^\/api\/bank\/trpc\/(?:bankPay|cards|spending|payYourself)\b/,
    new Set(['name', 'shop', 'merchant', 'reference', 'purpose', 'what', 'billLabel']),
  ],
  [/^\/api\/(?:people-pay|get-paid|money)\//, new Set(['name', 'shop', 'payee', 'title', 'note', 'who', 'sharedBy', 'sharedWith'])],
  [/^\/api\/v1\/groups\//, new Set(['name', 'ledBy', 'title'])],
  [/^\/api\/trade\/trpc\/notes\./, new Set(['setup', 'words'])],
  [/^\/api\/identity\/trpc\/developerKeys\./, new Set(['name'])],
  // The names of the addresses they pay.
  [/^\/api\/identity\/trpc\/preferences\./, new Set(['tag', 'note'])],
];
/** What a wallet is asked to sign names its own fields, and a network has the name it has for everybody. */
const OURS = new Set(['types', 'domain', 'network']);
/** Names that the app fills in itself. Whoever leaves one as it stands typed nothing, so it is said like any other word of ours. */
const GIVEN = new Set([
  'Everyday',
  'One merchant',
  'Trip',
  'My AI',
  'Wallet card',
  'Rent',
  'Breakouts',
  'Breakdowns',
  'Crowded longs',
  'BTC leaders',
]);

let all: ReadonlySet<string> = new Set();
const hears = new Set<(names: ReadonlySet<string>) => void>();
const tell = (names: ReadonlySet<string>): void => {
  all = names;
  for (const hear of hears) hear(all);
};
/** Notes the names in what came from `url`, or went there. */
export function noteTyped(url: string, said: unknown): void {
  const keys = BRINGS.find(([of]) => of.test(url))?.[1];
  if (!keys) return;
  const more = new Set<string>(),
    walk = (one: unknown): void => {
      if (typeof one !== 'object' || one === null) return;
      if (Array.isArray(one)) return one.forEach(walk);
      const its = one as Record<string, unknown>,
        /** "Into your savings" and "Shop pass $25" are titles that we write. */
        titled = its.kind !== 'saving' && its.way !== 'pass';
      for (const [key, value] of Object.entries(its))
        if (typeof value === 'string') {
          if (keys.has(key) && value && !all.has(value) && !GIVEN.has(value) && (key !== 'title' || titled)) more.add(value);
        } else if (!OURS.has(key)) walk(value);
    };
  walk(said);
  if (more.size) tell(new Set([...all, ...more]));
}
/** They belong to whoever is signed in, and leave with them. */
export const forgetTyped = (): void => tell(new Set());
/** Hears all of them, now and whenever there is another one. */
export function onTyped(hear: (names: ReadonlySet<string>) => void): void {
  hears.add(hear);
  hear(all);
}
