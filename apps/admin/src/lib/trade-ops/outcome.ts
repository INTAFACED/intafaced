export interface Blocker {
  readonly key: string;
  readonly owner: string;
  readonly text: string;
  readonly need: string;
}

export type Outcome<T> =
  | { readonly kind: 'ok'; readonly data: T; readonly asOf: string }
  | {
      readonly kind: 'refused';
      readonly code: string;
      readonly message: string;
      readonly status: number;
      readonly blocker: Blocker | null;
      readonly asOf: string;
    }
  | {
      readonly kind: 'unknown';
      readonly message: string;
      readonly asOf: string;
    };

export const ok = <T>(data: T, asOf: string = new Date().toISOString()): Outcome<T> => ({ kind: 'ok', data, asOf });

export const refused = (
  code: string,
  message: string,
  status = 409,
  blocker: Blocker | null = null,
  asOf: string = new Date().toISOString(),
): Outcome<never> => ({ kind: 'refused', code, message, status, blocker, asOf });

export const unknown = (message: string, asOf: string = new Date().toISOString()): Outcome<never> => ({ kind: 'unknown', message, asOf });

export const blocked = (blocker: Blocker): Outcome<never> => refused(`trade_ops.${blocker.key}`, blocker.text, 501, blocker);
