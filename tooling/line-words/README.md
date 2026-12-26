# `tooling/line-words` — 100-Beginner Sentence Comprehension Ruler

Tests short in-app sentences (<= 12 words) and buttons (<= 2 words) against 100 distinct AI-played beginners in English or German, graded by a separate blind judge.

## How it works

1. **Isolated readers (`personas.mjs`, `prompts.mjs`)**: Each of the 100 readers in a cohort runs in its own ephemeral, zero-history session with only their persona (age, country, first language, experience, emotional/situational state, reading habit — never any names of people), the single sentence, and the button. Readers never see the plan, hints, or other readers' answers.
2. **Pre-written true meanings (`specs.mjs`)**: The factual meaning and true button action for the 7 core moments (`start`, `before`, `open`, `day`, `loss`, `win`, `leave`) and 3 search-line answers (`ask_safe_yes`, `ask_safe_no`, `ask_today`) are written down beforehand.
3. **Separate blind judge (`prompts.mjs`, `runner.mjs`)**: A separate model grades anonymized batches of reader answers strictly against the pre-written truth. The judge never receives the candidate sentence text, button text, or version/draft/rewrite label.
4. **Zero-tolerance pass rules (`score.mjs`)**: A sentence passes only when:
   - `100` independent readers completed
   - `<= 12` sentence words, `<= 2` button words (or no button for read-only search answers), and `0` trader jargon terms
   - `>= 95/100` readers understood both the meaning and what pressing the button does
   - `0` readers read it as a promise/guarantee (e.g. "I can't lose more than $50")
   - `0` readers read it as advice to trade
   - `0` readers pressed believing nothing is sold, bought, ordered, or moved when the button initiates an action
5. **Two-sided calibration (`calibrate` + `control`)**: Proves the ruler both rejects three planted misleading sentences (a false promise, advice to trade, and a hidden sell action behind a reassuring button) AND passes a plainly good control sentence (`>= 95/100` clean, `0` fatal misreads).

## Usage

```bash
# Run deterministic unit tests (offline, no credentials needed)
node --test tooling/line-words/ruler.test.mjs

# Surface check a candidate line and button
node tooling/line-words/cli.mjs lint --sentence "You made $900. Move $300 to safe money?" --button "Move $300"

# Prove the ruler rejects all 3 planted traps AND passes the plainly good positive control
node tooling/line-words/cli.mjs calibrate --out /tmp/line-words-runs --concurrency 2
node tooling/line-words/cli.mjs control --out /tmp/line-words-runs --concurrency 2

# Evaluate a draft or rewrite on a fresh 100-reader cohort
node tooling/line-words/cli.mjs eval --moment start --lang en --cohort en-c1 --out /tmp/line-words-runs --concurrency 2
node tooling/line-words/cli.mjs eval --moment open --lang en --cohort en-c2 --sentence "..." --button "..." --out /tmp/line-words-runs --concurrency 2
```
