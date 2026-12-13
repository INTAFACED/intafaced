import { DOCS_PAGES, llmsTxt, markdownOf } from './developers-markdown';
import { openApiDocument, requestCollection } from './developers-reference';

export function developerFiles(): Record<string, string> {
  return {
    'openapi.json': JSON.stringify(openApiDocument(), null, 2),
    'collection.json': JSON.stringify(requestCollection(), null, 2),
    'llms.txt': llmsTxt(),
    ...Object.fromEntries(DOCS_PAGES.map((page) => [`${page.slug}.md`, markdownOf(page)])),
  };
}
