import { requireFounderPage } from '@/lib/founder-page';
import { DeskPage } from '@/components/trade-ops/desk-page';
import { AccountsSideBySide } from '@/components/trade-ops/accounts-side-by-side';
import { accountsUserId, readAccounts } from '@/lib/trade-ops/accounts';

export const dynamic = 'force-dynamic';

export default async function AccountsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const founder = await requireFounderPage();
  const asked = (await searchParams).userId;
  const userId = accountsUserId(asked);
  const view = userId ? await readAccounts(founder, userId) : null;
  return (
    <DeskPage
      title="Accounts"
      description="One person’s venue account and its ratio history beside their partner balance. Read-only: every figure is its source’s own, with its time. Each look is logged where the person sees it."
    >
      <AccountsSideBySide asked={typeof asked === 'string' ? asked : ''} invalid={asked !== undefined && !userId} view={view} />
    </DeskPage>
  );
}
