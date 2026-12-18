import { z } from 'zod';
import { helpArticle } from './help-guards';

export const helpSectionAnswer = z.object({
  category: z.object({ id: z.string(), name: z.string() }),
  section: z.object({ id: z.string(), name: z.string() }),
  articles: z.array(helpArticle),
});
export const HELP_SECTION_WINDOW = 100;

export type HelpLibraryPath = { kind: 'category'; id: string } | { kind: 'section'; id: string } | null;

export function helpLibraryPath(path: string): HelpLibraryPath {
  const match = /^\/help\/(category|section)\/([a-z0-9][a-z0-9-]{0,63})$/.exec(path);
  return match ? { kind: match[1] as 'category' | 'section', id: match[2]! } : null;
}

export const helpCategoryHref = (id: string) => `/help/category/${encodeURIComponent(id)}`;
export const helpSectionHref = (id: string) => `/help/section/${encodeURIComponent(id)}`;
