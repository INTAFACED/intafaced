import { bankTransferGet } from '@/lib/ops-desk/route';

export const dynamic = 'force-dynamic';

export const GET = (request: Request) => bankTransferGet(request);
