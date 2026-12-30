import { plain } from './match.ts';

/** How an order is to be carried out, in words that mean nothing else. A model that reads a sentence has no field for them, so nothing may drop them silently. */
const TERMS = {
  post: 'post only|maker only|(?:as|als) (?:a )?maker|maker order',
  reduce: 'reduce only',
  mode: 'iso|isolated|isoliert\\w*|cross margin|cross leverage|(?:\\d+ ?x|margin|hebel) cross|cross \\d+ ?x',
  spread: 'twap|ladder(?:ed)?|(?:in|over|across) (?!one\\b|1\\b)\\w+ (?:orders|buys|sells|entries|tranches|teilen|schritten|kaufen)',
  follows: 'trailing',
  at_once: 'ioc|fok|fill or kill|immediate or cancel',
} as const;
export type Term = { readonly is: keyof typeof TERMS; readonly said: string };
const KINDS = Object.entries(TERMS).map(([is, words]) => ({
  is: is as keyof typeof TERMS,
  said: new RegExp(`\\b(?:${words})\\b`),
  // "…, without post only": they let it go.
  gone: new RegExp(`\\b(?:no|not|without|ohne|nicht|kein\\w*) (?:any |a |the )?(?:${words})\\b`),
}));

/** Those that somebody said and didn't take back. */
export function termsOf(text: string): readonly Term[] {
  const said = plain(text);
  return KINDS.flatMap(({ is, said: re, gone }) => {
    const word = gone.test(said) ? undefined : re.exec(said)?.[0];
    return word === undefined ? [] : [{ is, said: word }];
  });
}
