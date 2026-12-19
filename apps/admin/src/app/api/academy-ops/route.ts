import { deskGet, deskPost } from '@/lib/ops-desk/route';

export const dynamic = 'force-dynamic';

export const GET = (request: Request) => deskGet(request, 'academy');
export const POST = (request: Request) =>
  deskPost(request, 'academy', [
    'academy.ambassador.appoint',
    'academy.ambassador.freeze',
    'academy.ambassador.unfreeze',
    'academy.residency.decide',
    'academy.cert.revoke',
    'academy.cert.exception',
  ]);
