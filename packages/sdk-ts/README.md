# Payments TypeScript SDK

Private merchant client. Not published. A blank base URL or API key refuses. There is no default host.

`getPayments` returns `{ items, nextCursor }`; `nextCursor` is `null` on the last page, and is passed back as `query.cursor`. Query values are strings; a JSON array is refused. Amounts stay decimal strings: a JSON number is refused on the way in and on the way out.
