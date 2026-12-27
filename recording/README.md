# A recorded minute, to compare old and new code on the same input

Temporary, for the speed jobs of 27 December 2026. This branch is never merged and goes when they are done.

- `market-messages.jsonl.gz`: 12,000 messages of the real market's public price stream, in the order they came, one JSON message a line. No accounts, traders or transaction names.
- `venue-answers.jsonl.gz`: 46 answers of the practice exchange to the trade service, one `{"path","text"}` a line; `text` is the answer word for word. Public prices only.
