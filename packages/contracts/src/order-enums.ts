import { z } from 'zod';

export const orderSideSchema = z.enum(['buy', 'sell']);
export const timeInForceSchema = z.enum(['GTC', 'IOC', 'FOK', 'PO', 'MOC', 'GTD', 'GTT']);
