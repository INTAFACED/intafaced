/**
 * What the connector offers an assistant, and the only calls it takes. Written down here, because zod's own writer of JSON Schema weighs 33 KB in the first
 * file of every page. `connector.test.ts` holds each shape against the contract (`assistantProposal`).
 */
const amount = {
  anyOf: [
    { type: 'string', pattern: '^[1-9]\\d{0,14}(?:\\.\\d{1,6})?$' },
    { type: 'string', maxLength: 8, pattern: '^0\\.0*[1-9]\\d*$' },
  ],
};
const whole = (minimum: number, maximum: number) => ({ type: 'integer', minimum, maximum });
const oneOf = (...values: readonly string[]) => ({ type: 'string', enum: values });
const time = {
  type: 'string',
  format: 'date-time',
  pattern:
    '^(?:(?:\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\\d|30)|(?:02)-(?:0[1-9]|1\\d|2[0-8])))T(?:(?:[01]\\d|2[0-3]):[0-5]\\d:[0-5]\\d(?:\\.\\d+)?(?:Z))$',
};
const shape = (properties: Readonly<Record<string, object>>, may: readonly string[] = []) => ({
  type: 'object',
  properties,
  ...(Object.keys(properties).length > may.length && { required: Object.keys(properties).filter((name) => !may.includes(name)) }),
  additionalProperties: false,
});
const tool = (name: string, description: string, inputSchema: object, readOnlyHint = false) => ({
  name,
  description,
  inputSchema,
  annotations: { readOnlyHint, idempotentHint: true, destructiveHint: false, openWorldHint: false },
});
export const tools = [
  tool(
    'test',
    'Prepare one test. For 1h use 90 days and ema_cross or sma_cross. For 1m use 2 days and sma_above_hold, which exits only at the stop or end. The owner confirms in Lab.',
    shape({
      market: oneOf('BTC', 'ETH', 'SOL', 'HYPE'),
      interval: oneOf('1h', '1m'),
      days: {
        anyOf: [
          { type: 'number', const: 90 },
          { type: 'number', const: 2 },
        ],
      },
      rule: oneOf('ema_cross', 'sma_cross', 'sma_above_hold'),
      fast: whole(2, 100),
      slow: whole(3, 200),
      money: amount,
      order: amount,
      stopPercent: amount,
    }),
  ),
  tool(
    'prepare_run',
    'Prepare a run of this test with exact limits and end. The owner confirms in the app.',
    shape({
      maxOpen: amount,
      maxLeverage: amount,
      dailyLoss: amount,
      totalLoss: amount,
      ordersPerMinute: whole(1, 60),
      until: time,
    }),
  ),
  tool(
    'prepare_payment',
    'Prepare one USDC draft by handle. For a one-time transfer add its purpose as a note. For group access include membership with the public offer code, chat, period and free days. Never substitute a direct transfer. No signature or payment.',
    shape(
      {
        handle: { type: 'string', pattern: '^[a-zA-Z0-9_]{3,30}$' },
        amount,
        asset: { type: 'string', const: 'USDC' },
        note: {
          type: 'string',
          minLength: 1,
          maxLength: 200,
          pattern: String.raw`^[^\u0000-\u001f\u007f-\u009f\u200e\u200f\u2028-\u202e\u2066-\u2069]+$`,
        },
        membership: shape({
          code: { type: 'string', pattern: '^[A-Za-z0-9_-]{12,40}$' },
          every: oneOf('month', 'week', 'minute'),
          freeDays: whole(0, 90),
          chat: oneOf('telegram', 'discord'),
        }),
      },
      ['note', 'membership'],
    ),
  ),
  tool('access', 'Show the six connection words before approval and access to this job afterwards.', shape({}), true),
  tool(
    'status',
    'Read shared final receipts and Lab figures. Unshared payment status is unknown. Say when results lost money after costs and advise against running a losing idea. Unshared results are unknown.',
    shape({}),
    true,
  ),
  tool('watch', 'Read a confirmed stop and its reason. Missing reports are unknown, never proof of safety.', shape({}), true),
];
