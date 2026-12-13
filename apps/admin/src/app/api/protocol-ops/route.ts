import { deskGet, deskPost } from '@/lib/ops-desk/route';

export const dynamic = 'force-dynamic';

export const GET = (request: Request) => deskGet(request, 'protocol');
export const POST = (request: Request) =>
  deskPost(request, 'protocol', ['protocol.pool.hide', 'protocol.pool.restore', 'protocol.market.delist', 'protocol.market.restore']);
