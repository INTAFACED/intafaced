import { requireFounderPage } from '@/lib/founder-page';
import { requireModulePage } from '@/lib/module-page-guard';
import { OpsDesk } from '@/components/ops-desk';
import { ShopAlarmPage } from '@/components/shop-alarm-page';
import { DESKS, SHOP_SECTION } from '@/lib/ops-desk/catalog';
import { loadDesk } from '@/lib/ops-desk/server';

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  requireModulePage('bank-ops');
  const founder = await requireFounderPage();
  const { userId } = founder.session;
  const { alarm } = await searchParams;
  if (typeof alarm === 'string' && /^\d{1,18}$/.test(alarm))
    return <ShopAlarmPage key={alarm} id={alarm} initial={await loadDesk(founder, 'bank', new Date(), [SHOP_SECTION])} userId={userId} />;
  return <OpsDesk spec={DESKS.bank} initial={await loadDesk(founder, 'bank')} userId={userId} />;
}
