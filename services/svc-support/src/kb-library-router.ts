import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import type { Principal } from '@intafaced/auth';
import type { SupportKbArticle, SupportKbLibrary } from '@intafaced/contracts';
import { supportKbArticleSchema } from '@intafaced/contracts/support';
import {
  supportKbLibraryNameProblem,
  supportKbPublishTextInputSchema,
  supportKbSaveCategoryInputSchema,
  supportKbSaveSectionInputSchema,
  SUPPORT_KB_CATEGORY_UNKNOWN,
  SUPPORT_KB_LIBRARY_INVALID,
  SUPPORT_KB_SECTION_UNKNOWN,
} from '@intafaced/contracts/support-kb-library';
import { scopedProcedure } from '@intafaced/contracts/trpc';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { SUPPORT_KB_LIBRARY } from '@intafaced/contracts/support-desk-settings-procedures';
import { supportRefusal } from './record-refusal.js';
import { KbCategoryUnknownError, type KbCategoryRow, type KbLibraryBook, type KbSectionRow } from './kb-library.js';
import { namesVendor } from './kb-catalog.js';
import { assertListKbLimit, kbViewerOf, requireSupportOps, type SupportService } from './support-service.js';
import { SUPPORT_KB_POPULAR } from '@intafaced/contracts/support-customer-procedures';
import { SUPPORT_KB_SECTION } from '@intafaced/contracts/support-kb-section-procedures';
import { SUPPORT_KB_NEEDS_SIGN_IN, SUPPORT_KB_TOPIC } from '@intafaced/contracts/support-kb-browse-procedures';

type Gate = (principal: Pick<Principal, 'scopes'> | null | undefined) => Promise<void>;

async function openSection(book: KbLibraryBook, sectionId: string): Promise<{ section: KbSectionRow; category: KbCategoryRow } | null> {
  const section = await book.section(sectionId);
  if (!section || section.retired) return null;
  const category = (await book.categories()).find((row) => row.id === section.categoryId && !row.retired);
  return category ? { section, category } : null;
}

function refuseName(name: string): void {
  if (supportKbLibraryNameProblem(name)) throw new TRPCError({ code: 'BAD_REQUEST', message: SUPPORT_KB_LIBRARY_INVALID });
  if (namesVendor(name)) throw new TRPCError({ code: 'BAD_REQUEST', message: 'support.kb_vendor_name' });
}

const byTitle = (a: SupportKbArticle, b: SupportKbArticle) => (a.title ?? a.id).localeCompare(b.title ?? b.id) || a.id.localeCompare(b.id);

function mostUsedThenOneATopic({
  articles,
  categories,
  sections,
  uses,
}: {
  articles: readonly SupportKbArticle[];
  categories: readonly KbCategoryRow[];
  sections: readonly KbSectionRow[];
  uses: ReadonlyMap<string, number>;
}): SupportKbArticle[] {
  const open = categories.filter((category) => !category.retired);
  const shelves = open.map((category) =>
    sections
      .filter((section) => section.categoryId === category.id && !section.retired)
      .flatMap((section) => articles.filter((article) => article.sectionId === section.id).sort(byTitle)),
  );
  const filed = new Set(shelves.flat().map((article) => article.id));
  const turns = Array.from({ length: Math.max(0, ...shelves.map((shelf) => shelf.length)) }, (_, turn) =>
    shelves.flatMap((shelf) => shelf.slice(turn, turn + 1)),
  ).flat();
  const unfiled = articles.filter((article) => !filed.has(article.id)).sort(byTitle);
  return [...turns, ...unfiled]
    .map((article, place) => ({ article, place, uses: uses.get(article.id) ?? 0 }))
    .sort((a, b) => b.uses - a.uses || a.place - b.place)
    .map((row) => row.article);
}

const inlineSchema1 = z.object({ id: z.string(), name: z.string(), position: z.number().int(), retired: z.boolean() });
const inlineSchema2 = z.object({
  id: z.string(),
  categoryId: z.string(),
  name: z.string(),
  position: z.number().int(),
  retired: z.boolean(),
});

export function kbLibraryProcedures(
  book: KbLibraryBook,
  support: Pick<SupportService, 'listKbVisible' | 'listKbUse' | 'publishKbText' | 'kbNeedsSignIn'>,
  helpCentreOpen: Gate,
  mapError: (err: unknown) => never,
) {
  return {
    kbLibrary: mountRecord(
      SUPPORT_KB_LIBRARY,
      async ({ ctx }): Promise<SupportKbLibrary> => {
        await helpCentreOpen(ctx.principal);
        const [categories, sections, articles] = await Promise.all([
          book.categories(),
          book.sections(),
          support.listKbVisible(kbViewerOf(ctx.principal)),
        ]);
        const counts = new Map<string, number>();
        for (const article of articles) if (article.sectionId) counts.set(article.sectionId, (counts.get(article.sectionId) ?? 0) + 1);
        return {
          categories: categories
            .filter((category) => !category.retired)
            .map((category) => ({
              id: category.id,
              name: category.name,
              position: category.position,
              sections: sections
                .filter((section) => section.categoryId === category.id && !section.retired)
                .map((section) => ({
                  id: section.id,
                  categoryId: section.categoryId,
                  name: section.name,
                  position: section.position,
                  articleCount: counts.get(section.id) ?? 0,
                })),
            })),
        };
      },
      supportRefusal,
    ),

    kbSection: mountRecord(
      SUPPORT_KB_SECTION,
      async ({ ctx, input }) => {
        await helpCentreOpen(ctx.principal);
        try {
          const limit = assertListKbLimit(input.limit);
          const [open, visible] = await Promise.all([openSection(book, input.sectionId), support.listKbVisible(kbViewerOf(ctx.principal))]);
          if (!open) throw new TRPCError({ code: 'NOT_FOUND', message: SUPPORT_KB_SECTION_UNKNOWN });
          const articles = visible
            .filter((article) => article.sectionId === open.section.id)
            .sort(byTitle)
            .slice(0, limit);
          return {
            category: { id: open.category.id, name: open.category.name },
            section: { id: open.section.id, name: open.section.name },
            articles,
          };
        } catch (err) {
          if (err instanceof TRPCError) throw err;
          mapError(err);
        }
      },
      supportRefusal,
    ),

    kbPopular: mountRecord(
      SUPPORT_KB_POPULAR,
      async ({ ctx, input }) => {
        await helpCentreOpen(ctx.principal);
        const [categories, sections, articles, used] = await Promise.all([
          book.categories(),
          book.sections(),
          support.listKbVisible(kbViewerOf(ctx.principal)),
          support.listKbUse(),
        ]);
        return mostUsedThenOneATopic({ articles, categories, sections, uses: new Map(used.map((row) => [row.articleId, row.uses])) }).slice(
          0,
          input.limit,
        );
      },
      supportRefusal,
    ),

    kbTopic: mountRecord(
      SUPPORT_KB_TOPIC,
      async ({ ctx, input }) => {
        await helpCentreOpen(ctx.principal);
        const [categories, sections, visible] = await Promise.all([
          book.categories(),
          book.sections(),
          support.listKbVisible(kbViewerOf(ctx.principal)),
        ]);
        const open = sections.filter((section) => !section.retired);
        const filedIn = open.find((section) => section.id === visible.find((article) => article.id === input.id)?.sectionId);
        const topic = categories.find((category) => category.id === filedIn?.categoryId && !category.retired);
        if (!topic) return null;
        const articles = open
          .filter((section) => section.categoryId === topic.id)
          .flatMap((section) => visible.filter((article) => article.sectionId === section.id).sort(byTitle));
        return {
          topic: { id: topic.id, name: topic.name },
          count: articles.length,
          articles: articles.filter((article) => article.id !== input.id).slice(0, input.limit),
        };
      },
      supportRefusal,
    ),

    kbNeedsSignIn: mountRecord(
      SUPPORT_KB_NEEDS_SIGN_IN,
      async ({ ctx, input }) => {
        await helpCentreOpen(ctx.principal);
        return { signIn: await support.kbNeedsSignIn(input.id, kbViewerOf(ctx.principal)) };
      },
      supportRefusal,
    ),

    kbSaveCategory: scopedProcedure('support:ops')
      .input(supportKbSaveCategoryInputSchema)
      .output(inlineSchema1)
      .mutation(async ({ ctx, input }) => {
        requireSupportOps(ctx.principal!);
        refuseName(input.name);
        return book.saveCategory(
          { id: input.id, name: input.name.trim(), position: input.position, retired: input.retired ?? false },
          { actorId: ctx.principal!.userId, reason: input.reason },
        );
      }),

    kbSaveSection: scopedProcedure('support:ops')
      .input(supportKbSaveSectionInputSchema)
      .output(inlineSchema2)
      .mutation(async ({ ctx, input }) => {
        requireSupportOps(ctx.principal!);
        refuseName(input.name);
        try {
          return await book.saveSection(
            {
              id: input.id,
              categoryId: input.categoryId,
              name: input.name.trim(),
              position: input.position,
              retired: input.retired ?? false,
            },
            { actorId: ctx.principal!.userId, reason: input.reason },
          );
        } catch (err) {
          if (err instanceof KbCategoryUnknownError) throw new TRPCError({ code: 'NOT_FOUND', message: SUPPORT_KB_CATEGORY_UNKNOWN });
          throw err;
        }
      }),

    kbPublishText: scopedProcedure('support:ops')
      .input(supportKbPublishTextInputSchema)
      .output(supportKbArticleSchema)
      .mutation(async ({ ctx, input }) => {
        requireSupportOps(ctx.principal!);
        if (!(await openSection(book, input.sectionId))) {
          throw new TRPCError({ code: 'PRECONDITION_FAILED', message: SUPPORT_KB_SECTION_UNKNOWN });
        }
        try {
          return await support.publishKbText(input);
        } catch (err) {
          mapError(err);
        }
      }),
  };
}
