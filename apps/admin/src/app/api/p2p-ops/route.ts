import { deskDirectPost, deskGet } from '@/lib/ops-desk/route';

export const dynamic = 'force-dynamic';

export const GET = (request: Request) => deskGet(request, 'p2p');
export const POST = (request: Request) => deskDirectPost(request, 'p2p');
