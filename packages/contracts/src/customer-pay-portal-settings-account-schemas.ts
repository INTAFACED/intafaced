import { z } from 'zod';

export const timestamp = z.string().datetime({ offset: true });
export const status = z.enum(['pending', 'active', 'suspended', 'closed']);
export const kyb = z.enum(['none', 'pending', 'approved', 'rejected']);
