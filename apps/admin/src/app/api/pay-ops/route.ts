import { deskGet } from '@/lib/ops-desk/route';

export const dynamic = 'force-dynamic';

export const GET = (request: Request) => deskGet(request, 'pay');
