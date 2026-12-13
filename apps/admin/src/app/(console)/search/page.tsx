import { CrossSearch } from '@/components/cross-search';
import '@/components/desk.css';
import { requireFounderPage } from '@/lib/founder-page';
import { searchPlan, searchQuery } from '@/lib/search/cross-search';
import { crossSearch } from '@/lib/search/server';

export const dynamic = 'force-dynamic';

export default async function SearchPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const founder = await requireFounderPage();
  const raw = (await searchParams).q;
  const parsed = searchQuery(typeof raw === 'string' ? raw : null);
  if ('error' in parsed) {
    return (
      <div className="dk-stack" data-testid="cross-search">
        <h1>Search</h1>
        <p className="adm-callout" data-tone="warn" role="status" data-testid="cross-search-problem">
          {parsed.error}
        </p>
      </div>
    );
  }
  const answer = await crossSearch(founder, searchPlan(parsed.q));
  return <CrossSearch answer={answer} />;
}
