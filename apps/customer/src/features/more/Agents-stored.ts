import { z } from 'zod';
import { uuid } from '@intafaced/contracts/customer-more-agents';

export const inspectionSchema = z.object({ owner: uuid, id: uuid, agentId: z.string().min(1) });
