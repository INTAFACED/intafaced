import { deskGet, deskPost } from '@/lib/ops-desk/route';

export const dynamic = 'force-dynamic';

export const GET = (request: Request) => deskGet(request, 'more');
export const POST = (request: Request) => deskPost(request, 'more', ['ops.venue_cost.record', 'ops.capital.threshold.set']);
