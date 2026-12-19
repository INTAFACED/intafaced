import type { DemoHooks } from './demo-hooks';
import type { MessageAction } from './messages';
import { messages, say, sayWorking } from './ui';

const WORD: MessageAction = { do: 'keep-word', word: { action: 'buy', thing: 'coin:ETH', word: 'demo' } };
const AGAIN: MessageAction = { do: 'read-prices' };

export function addDemoMessages(win: Window) {
  const demo = (win as { __demo?: DemoHooks }).__demo;
  if (!demo) return;
  let work: ReturnType<typeof sayWorking> | null = null;
  demo.message = (kind) => {
    if (kind === 'plain') say('A plain demo message');
    else if (kind === 'one') say('A demo message with one action', undefined, [WORD]);
    else if (kind === 'two') say('A demo message with two actions', undefined, [WORD, AGAIN]);
    else if (kind === 'failed')
      messages.tell({ title: 'A demo failure', sub: 'No money in it.', tone: 'error', actions: [AGAIN] }, (t) =>
        Boolean(t.done || t.sticky),
      );
    else if (kind === 'work') work = sayWorking('Demo work is running');
    else if (kind === 'worked') work?.done({ title: 'Demo work is done' });
    else work?.failed({ title: 'Demo work failed' });
  };
}
