declare module '*/look-gate/fixture-answer.mjs' {
  export function fixtureAnswer(
    href: string,
    method: string,
    body: string,
    options: { signedIn: boolean; now: number },
  ): { status: number; json: unknown } | null;
  export const SIGNED_OUT: string[];
  export const VIEW: Record<string, unknown>;
}

declare module '*/look-gate/kit-set.mjs' {
  export const KIT_CONFIG: { oldNames: string; deskSet: Record<string, string>; controlWrapper: string };
}
