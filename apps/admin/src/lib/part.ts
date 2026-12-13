export type Part<T> =
  | { readonly kind: 'ok'; readonly data: T }
  | {
      readonly kind: 'failed';
      readonly message: string;
      readonly code: string | null;
      readonly notBuilt: boolean;
      readonly forbidden: boolean;
    };
