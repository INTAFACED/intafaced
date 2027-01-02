-- An API key never stops or starts our books: `ledger:ops` joins what only a person's own session may hold.
ALTER TABLE identity.api_keys DROP CONSTRAINT api_keys_no_withdraw_ck;
ALTER TABLE identity.api_keys ADD CONSTRAINT api_keys_no_withdraw_ck CHECK (NOT (scopes && ARRAY[
  'trade:withdraw', 'admin:treasury', 'bank:card', 'admin:read', 'admin:write', 'admin:compliance', 'support:ops', 'support:lookup',
  'market:ops', 'campaigns:ops', 'ledger:ops', 'agents:execute'
]::text[]));
