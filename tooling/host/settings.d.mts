type Values = Record<string, string>;
export interface OwnerFile {
  env: Values;
  own: Record<string, Values>;
}
export const NEEDED: readonly string[];
export function readOwnerFile(text: string): OwnerFile;
export function makeSettings(of: {
  as: 'production' | 'copy' | 'rehearsal';
  owner: OwnerFile;
  compose: string;
}): OwnerFile & { sender: { publicKey: string; privateKey: string; token: string; subject: string } };
