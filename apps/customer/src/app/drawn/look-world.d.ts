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

declare module '*/demo-world/index.mjs' {
  export const DEMO_NOW: number;
  export function demoAnswer(
    href: string,
    method: string,
    body: string,
    options: { signedIn: boolean; now?: number; room?: string },
  ): { status: number; json: unknown } | null;
}
declare module '*/demo-world/wallet.mjs' {
  export const DEMO_WALLET: string;
  export function walletAnswer(
    href: string,
    method: string,
    options: { now: number; status?: { status: number; json: unknown } | null },
  ): { status: number; json: unknown } | null;
}
