import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { AuthError } from '@intafaced/auth';
import { EXECUTION_OMS_CONSUMER_PATH, registerExecutionOmsConsumerRoutes } from './execution-oms-consumer-door.js';

describe('execution OMS consumer door', () => {
  it('refuses a caller who is not an operator', async () => {
    const app = Fastify();
    registerExecutionOmsConsumerRoutes(app, async () => {
      throw new AuthError('An operator token is required', 'token.invalid');
    });
    const res = await app.inject({ method: 'GET', url: EXECUTION_OMS_CONSUMER_PATH });
    expect(res.statusCode).toBe(401);
    await app.close();
  });
});
