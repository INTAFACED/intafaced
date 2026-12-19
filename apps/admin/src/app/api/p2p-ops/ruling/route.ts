import { deskPost, disputeRulingGet } from '@/lib/ops-desk/route';

export const dynamic = 'force-dynamic';

export const GET = (request: Request) => disputeRulingGet(request);
export const POST = (request: Request) => deskPost(request, 'p2p', ['p2p.dispute.resolve']);
