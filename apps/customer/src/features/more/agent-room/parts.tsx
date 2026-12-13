import { type HTMLAttributes, type ReactNode } from 'react';
import { Text, TextArea as KitTextArea, type TextAreaProps } from '@intafaced/ui/lit';
import { Sheet } from '@intafaced/ui/lit/templates';

export { FailureBox as Failure, ReadView as Read, RecordTable as DataTable } from '../../../shared/record/record-parts';

export function Panel({ title, children, ...rest }: { title?: ReactNode; children: ReactNode } & HTMLAttributes<HTMLElement>) {
  return (
    <section {...rest} className="lt-stack">
      {title ? (
        <Text as="h2" variant="heading">
          {title}
        </Text>
      ) : null}
      {children}
    </section>
  );
}

export function Dialog({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  return (
    <Sheet open title={title} onClose={onClose}>
      <div className="lt-stack">{children}</div>
    </Sheet>
  );
}

export function TextArea({ maxLength = 10000, rows = 5, ...rest }: TextAreaProps) {
  return <KitTextArea {...rest} maxLength={maxLength} rows={rows} />;
}

export { Field } from '@intafaced/ui/lit';
