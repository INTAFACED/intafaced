# feature-kit

What every feature service does the same way while it runs. A change in here touches all of them, so it stays small: what only one feature needs doesn't belong here.

| File            | What it is for                                                                                                                                                                                                                                    |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `exchange.ts`   | Where a service reads: the real address, which the service itself names in one file of its own, or a stand-in on this computer. And its share of the exchange's limit: blank means that no request leaves. No real address stands in this package |
| `serve.ts`      | `writtenCalls(server, name)`: what comes in and what goes out is checked against its record. A refusal has its name at the top too: `{ "code": "x.y", "error": { "code": "x.y", "message": "..." } }`                                             |
| `caller.ts`     | Who asks, for a limit per caller. `x-forwarded-for` counts only from the front door, whose address is a setting. Blank: the header is ignored. An IPv6 caller counts by their /64                                                                 |
| `person-key.ts` | A person's key from `x-<name>-key` or `Authorization`                                                                                                                                                                                             |
| `signed-in.ts`  | `signedInReader(...)`: which person the front door has signed; a program's key and a part of an account are nobody. `person(...)` gives them or refuses with `<name>.sign_in`                                                                     |
| `line.ts`       | `overSafeLine(postgres(url, ...))`: a database on another machine is reached encrypted, or by a name the owner wrote down in `DATABASE_WITHOUT_ENCRYPTION`                                                                                        |

What only tests need is in `feature-test-kit`, so that nothing of it gets into a running image.
