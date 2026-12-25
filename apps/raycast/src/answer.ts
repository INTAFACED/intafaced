/** What a command, the card and the sign in the menu bar show. All of them ask here, so they can't differ. */
import { tell, type Told } from './engine/tell';
import { kept } from './keep';
import { look, type Look } from './look';

export type Shown =
  | { readonly is: 'no address' }
  /** Nothing is known now. An answer from before is never shown in its place. */
  | { readonly is: 'no answer'; readonly words: string }
  | { readonly is: 'told'; readonly address: string; readonly told: Told };

/** Raycast gives a card half a minute for everything. */
const PATIENCE = 25_000;
const SILENT = 'Hyperliquid didn’t answer, so I don’t know how your trades stand.';

export async function ask(by: Look | null = look): Promise<Shown> {
  if (by === null) return { is: 'no answer', words: 'This version can’t read an account yet.' };
  const mine = await kept();
  if (mine === null) return { is: 'no address' };
  let late: NodeJS.Timeout | undefined;
  try {
    const reading = await Promise.race([
      by(mine.address),
      new Promise<never>((_, no) => {
        late = setTimeout(() => no(new Error(SILENT)), PATIENCE);
      }),
    ]);
    return { is: 'told', address: mine.address, told: tell(reading, mine.known) };
  } catch {
    return { is: 'no answer', words: SILENT };
  } finally {
    clearTimeout(late);
  }
}
