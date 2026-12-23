# Decider

A decider is a small, cheap model that answers one question with one number. It picks the number from a published list, so everyone can look up what an answer means and count how often it was right.

The first list, [`codes/ticket-sorting.v1.json`](codes/ticket-sorting.v1.json), sorts a new ticket: is it a bug, a feature, a question, too vague to start?

## How a list works

- Each code has a number from 0 to 255, a short name, one plain sentence and one example.
- **0 always means "not mine: pass it up".** A decider that is unsure says 0, and someone else looks.
- The codes under `wins` beat all others when they fit, the first one strongest. For tickets these are "touches customer data" and "needs a person".
- **A code sorts work. It never gives permission.** No number means "yes, do it".

## Asking a model

```sh
export TOMRADERY_DECIDER_URL=http://localhost:11434/v1   # any OpenAI-compatible chat API; this is Ollama
export TOMRADERY_DECIDER_KEY=...                         # only if the server wants one
pnpm exec tomradery-decide --codes packages/decider/codes/ticket-sorting.v1.json --model <name> < ticket.txt
```

The command prints the code. In TypeScript, `decide({ text, codes, model })` also returns the model, the time in milliseconds and the token counts if the server reports them.

- Anything but exactly one listed code becomes 0 with a reason: `bad output`, `refusal`, `timeout` (60 seconds unless you pass `timeoutMs`) or `error`. The command prints the reason to stderr and still exits 0. It exits 1 only when it is called wrongly or cannot use the code list.
- There are no retries.
- The address, the key and the text are never logged.
- The model gets the text as a JSON value in its own message, apart from the instructions. A text can still talk a weak model into the wrong *listed* code. That is one more reason why a code never gives permission.
- Requests set `temperature` to 0. A model that refuses that setting gives `error: HTTP 400`.

## Changing a list

A published list never changes, because old answers must keep their meaning. To change one:

1. Copy the file to the next version, for example `ticket-sorting.v2.json`, and raise `version` in it.
2. Give every new or reworded code a number that no earlier version used. You can drop a code, but its number stays taken. Only the example can change under the same number.
3. Add the new file to `PUBLISHED` in `src/index.test.ts`. The failing test prints the value to use.

`pnpm test` refuses a list with a number or name used twice, a missing 0, a number reused from an earlier version, or wording that gives permission or approves something. That last check looks for known words, so read new wording yourself too.

## Grading

`pnpm grade`, from the repository root, shows public GitHub issues one at a time next to the code list. Press the number of the code that fits; `s` skips, `u` undoes, `m` shows a long text whole, `q` stops. Every answer is saved at once, so stop whenever you like. A skipped example comes back next time.

- **People grade, never an AI.** The grades are what a decider is measured against. The tool shows no model's answer and not the other grader's either.
- **A second person** runs `pnpm grade --second`. When both have graded the same text for some examples, the tool says on leaving how often they agreed.
- Grades go to `examples/grades/`, one file per grader, called first and second. Commit them. A grade holds the issue's link, a fingerprint of the text as it was then, the code, the list with its version and the date, and no name.
- Texts are fetched when needed into `examples/.cache/`, which git ignores. GitHub allows 60 an hour without a token; `GITHUB_TOKEN=$(gh auth token) pnpm grade` raises that.

[`examples/ticket-sorting.v1.jsonl`](../../examples/ticket-sorting.v1.jsonl) lists the 500 issues, 20 from each of 25 public repositories. `src/pick-examples.ts` drew them and says how to repeat the draw.
