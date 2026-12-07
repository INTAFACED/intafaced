/**
 * What `features/more/Agents.tsx` keeps in this browser (never a service's answer), apart from its calls (moved by
 * tooling/codemod/hand-schemas/run.mjs).
 */
import { z } from 'zod';
import { uuid } from '@intafaced/contracts/customer-more-agents';

export const inspectionSchema = z.object({ owner: uuid, id: uuid, agentId: z.string().min(1) });
