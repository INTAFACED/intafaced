import type { ReactNode } from 'react';
import { Icon, Row, type IconName } from '@intafaced/ui/app';

export function StepCard({
  testId,
  icon,
  title,
  sub,
  end,
}: {
  testId: string;
  icon: IconName;
  title: ReactNode;
  sub?: ReactNode;
  end?: ReactNode;
}) {
  return (
    <div data-testid={testId}>
      <Row
        size="card"
        lead={<Icon name={icon} small />}
        name={
          <span role="heading" aria-level={2}>
            {title}
          </span>
        }
        sub={sub}
        trailing={end}
      />
    </div>
  );
}
