import { useResource } from '../../../shared/resource';
import type { PersonalPayApi } from '../pay-api';
import type { TodoItem } from '../schemas';
import { PayState, PayTime } from '../volt/parts';
import { consoleCopy } from './p2p-console-copy';

const TODO_LABEL = {
  payment_required: 'todoPay',
  release_required: 'todoRelease',
  counterparty_action: 'todoOther',
  dispute_open: 'todoDispute',
} as const;

export function MerchantTodos({ pay, userId }: { pay: PersonalPayApi; userId: string | null }) {
  const { Copy, t } = consoleCopy.useCopy();
  const todos = useResource((signal) => pay.todos(signal), `pay:todos:${userId}`);
  return (
    <section className="lt-stack" aria-label={t('todoTitle')} data-testid="merchant-todos">
      <h3>
        <Copy k="todoTitle" />
      </h3>
      <PayState resource={todos.resource} retry={todos.reload}>
        {(items) =>
          items.length === 0 ? (
            <p className="lt-hint">
              <Copy k="todoNone" />
            </p>
          ) : (
            <ol className="lt-stack">
              {items.map((item) => (
                <TodoRow key={item.tradeId} item={item} />
              ))}
            </ol>
          )
        }
      </PayState>
    </section>
  );
}

function TodoRow({ item }: { item: TodoItem }) {
  const { Copy } = consoleCopy.useCopy();
  return (
    <li data-testid="todo-item" data-trade-id={item.tradeId} data-kind={item.kind}>
      <strong>
        <Copy k={TODO_LABEL[item.kind]} />
      </strong>{' '}
      · {item.amount} {item.asset} · {item.fiatAmount} {item.fiatCurrency} ·{' '}
      {item.deadlineAt ? (
        <>
          <Copy k="todoBy" /> <PayTime value={item.deadlineAt} />
        </>
      ) : (
        <Copy k="todoNoDeadline" />
      )}{' '}
      <a className="lt-link" href={item.link}>
        <Copy k="todoOpen" />
      </a>
    </li>
  );
}
