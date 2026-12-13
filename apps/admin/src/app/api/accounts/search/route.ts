import { accountSearchGet } from '@/lib/account-search/route';

export const dynamic = 'force-dynamic';

export const GET = (request: Request) => accountSearchGet(request);
