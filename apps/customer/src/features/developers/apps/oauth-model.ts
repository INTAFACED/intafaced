import { oauthRedirectUrlProblem } from '@intafaced/contracts/oauth';

function parseList(text: string, separator: RegExp): string[] {
  return [
    ...new Set(
      text
        .split(separator)
        .map((entry) => entry.trim())
        .filter(Boolean),
    ),
  ];
}
export const parseScopeInput = (text: string) => parseList(text, /[\s,]+/);
export const parseRedirectInput = (text: string) => parseList(text, /\s+/);

export function firstBadRedirect(urls: readonly string[]): string | null {
  return urls.find((url) => oauthRedirectUrlProblem(url) !== null) ?? null;
}
