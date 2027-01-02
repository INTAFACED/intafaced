/** Whether our server gives out another version of the app than the one this page runs. Each version's first file has a name of its own. */
const ENTRY = /\/assets\/index-[\w-]+\.js/;
export const entryOf = (page: string): string | null => ENTRY.exec(page)?.[0] ?? null;
/** Null: nobody could say. */
export async function isNewer(): Promise<boolean | null> {
  const here = [...document.scripts].map((one) => entryOf(one.src)).find((name) => name !== null);
  if (!here) return null;
  try {
    const page = await fetch('/', { cache: 'no-store', signal: AbortSignal.timeout(5_000) });
    const there = page.ok ? entryOf(await page.text()) : null;
    return there === null ? null : there !== here;
  } catch {
    return null;
  }
}
