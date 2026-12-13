import { tradeOpsRoute } from '@/lib/trade-ops/bff';
import { handleMatchingRequest } from '@/lib/trade-ops/matching-edge';

export const dynamic = 'force-dynamic';

export const POST = (req: Request) => tradeOpsRoute(req, handleMatchingRequest);
