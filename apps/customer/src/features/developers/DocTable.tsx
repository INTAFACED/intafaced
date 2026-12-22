import { createContext, useContext, type TableHTMLAttributes } from 'react';

export const InDesk = createContext(false);

export function DocTable({ className, ...props }: TableHTMLAttributes<HTMLTableElement>) {
  const desk = useContext(InDesk);
  return <table {...props} className={[desk ? 'dev-doctable' : 'lt-table', className].filter(Boolean).join(' ')} />;
}
