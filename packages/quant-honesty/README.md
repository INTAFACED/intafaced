# @intafaced/quant-honesty

Refuse-first contracts for §29 Quant backtest surfaces. D-S-18 permits contracts and refusal paths before §27 Connect exists and forbids producing a performance claim before the evidence exists. This package has no backtest engine, data lake, return calculation, ranking engine or UI.

- A refusal is never turned into a caveated chart.
- Historical return is never an ordering: no returns-ranked leaderboard.
- Live and simulated performance labels get the same visual weight.
- Law: `docs/adr/2026-08-04-predict-quant-connect-law.md`.
