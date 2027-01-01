export type Provenance = 'human' | 'machine';

export interface LocaleFile {
  readonly meta: { readonly provenance: Provenance; readonly reviewedAt: string | null };
  readonly messages: Readonly<Record<string, unknown>>;
}
