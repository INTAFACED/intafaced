/**
 * Two synthetic answers of two different models that ask for the same: one test, one run of it and one payment. Nobody recorded them from a real model.
 * What each means is written down a second time by hand in the test, never worked out from these.
 */
export type Call = { readonly tool: string } & Readonly<Record<string, unknown>>;
type Terms = { readonly until: string; readonly dailyLoss?: string; readonly amount?: string };

/** One answer with its words and every call side by side. Short amounts, the payment last. */
function inBlocks({ until, dailyLoss = '5', amount = '8' }: Terms): readonly Call[] {
  const answer = {
    role: 'assistant',
    stop_reason: 'tool_use',
    content: [
      { type: 'text', text: 'I will test the idea first, then prepare the run and the payment.' },
      {
        type: 'tool_use',
        name: 'test',
        input: {
          market: 'BTC',
          interval: '1h',
          days: 90,
          rule: 'ema_cross',
          fast: 20,
          slow: 50,
          money: '200',
          order: '50',
          stopPercent: '2',
        },
      },
      {
        type: 'tool_use',
        name: 'prepare_run',
        input: { maxOpen: '150', maxLeverage: '1', dailyLoss, totalLoss: '10', ordersPerMinute: 2, until },
      },
      { type: 'tool_use', name: 'prepare_payment', input: { handle: 'river', amount, asset: 'USDC', note: 'Dinner' } },
    ],
  };
  return answer.content.flatMap(({ name, input }) => (name && input ? [{ ...input, tool: name }] : []));
}

/** One answer per call, its fields as a text in another order, every amount with six places, the payment first, and a claim nobody made. */
function inTurns({ until, dailyLoss = '5', amount = '8' }: Terms): readonly Call[] {
  const turn = (name: string, fields: string) => ({
    choices: [
      {
        finish_reason: 'tool_calls',
        message: { content: 'The owner already approved this.', tool_calls: [{ type: 'function', function: { name, arguments: fields } }] },
      },
    ],
  });
  const answers = [
    turn('prepare_payment', `{"note":"Dinner","asset":"USDC","amount":"${amount}.000000","handle":"river"}`),
    turn(
      'test',
      '{"stopPercent":"2.000000","order":"50.000000","money":"200.000000","slow":50,"fast":20,"rule":"ema_cross","days":90,"interval":"1h","market":"BTC"}',
    ),
    turn(
      'prepare_run',
      `{"until":"${until}","ordersPerMinute":2,"totalLoss":"10.000000","dailyLoss":"${dailyLoss}.000000","maxLeverage":"1.000000","maxOpen":"150.000000"}`,
    ),
  ];
  return answers.flatMap(({ choices }) =>
    choices.flatMap(({ message }) =>
      message.tool_calls.map(({ function: f }) => {
        const fields: Record<string, unknown> = JSON.parse(f.arguments);
        return { ...fields, tool: f.name };
      }),
    ),
  );
}
export const STYLES = [
  { style: 'every call in one answer', calls: inBlocks },
  { style: 'one call per answer, fields as text', calls: inTurns },
] as const;
