'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { customerId } from '@/lib/customer-record/tabs';
import { useHydrated } from '@/lib/hooks/use-outside';
import './desk.css';

export function CustomerRecordFinder() {
  const router = useRouter();
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const hydrated = useHydrated();
  return (
    <form
      className="adm-callout dk-stack"
      data-tone="info"
      aria-labelledby="h-customer-record"
      onSubmit={(event) => {
        event.preventDefault();
        const id = customerId(value.trim());
        if (id === null) {
          setError('That is not an account id. An account id looks like 0b6f7a3e-1c2d-4e5f-8a9b-0c1d2e3f4a5b.');
          return;
        }
        setError(null);
        router.push(`/accounts/${id}`);
      }}
    >
      <strong id="h-customer-record">Customer record</strong>
      <p>One customer across money, trade, pay, cards and tickets, each read from its own service.</p>
      <fieldset className="dk-stack dk-fieldset" disabled={!hydrated} data-testid="customer-record-finder-controls">
        <label className="adm-field">
          Account id
          <input
            className="adm-input"
            name="customer-id"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            autoComplete="off"
            spellCheck={false}
          />
        </label>
        <div className="dk-row">
          <button type="submit" className="adm-btn" data-tone="primary">
            Open customer record
          </button>
        </div>
      </fieldset>
      {error && (
        <p role="alert" className="dk-muted">
          {error}
        </p>
      )}
    </form>
  );
}
