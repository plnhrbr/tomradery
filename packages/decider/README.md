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

## Asking two models

`decideTogether({ text, codes, models: [first, second] })` asks two different models the same question at once.

- If both give the same code, that code stands. Anything else becomes 0 with a reason: `disagreed`, `one-abstained` or `both-abstained`. A model abstains when its answer is 0, whether it chose 0 or failed to answer. `answers` always holds both answers.
- Pick models from different families, because relatives share blind spots. If both names look like one family, the result carries a `warning`; show it. The check only reads the names, so it misses a renamed model.
- `checkShare` is the share of agreed answers marked `check: true` for a person to check: 0.05 (5%) unless you set another number from 0 to 1. **Agreement is a signal, not proof.** Two models can be wrong together, and only these checks show how often they are.
- A hash of the text picks the answers to check, so a rerun picks the same ones. It is not a secret: someone who writes a text can work out whether it will be picked.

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

## Scoring

```sh
pnpm score --models <a>,<b> --prices 0.10/0.40,0/0
```

This asks one or two models about every example the first grader graded and compares their answers with that person's. It uses the address and key from [Asking a model](#asking-a-model). `--prices` is optional: dollars per million input and output tokens, one pair of numbers for each model in the same order.

Each run writes a Markdown report and a JSON file with every answer to `examples/scores/`. They hold links and numbers, no texts.

- **The worst mistakes come first**: tickets that touch customer data or need a person, but got another code. A 0 is not such a mistake, because someone else then looks. It is counted beside them.
- **Accuracy counts only real answers.** How often a decider answered 0, and why, stands next to it.
- **Every rate has its sample size and a 95% interval.** With two models, the report compares them on the examples both answered and says when there are too few to tell them apart.
- **Two models also get a row together**: the code both gave, or 0 when they differ.
- **The baseline** always answers the code people gave most often, apart from 0. A decider has to beat it.
- **A grade belongs to the text the person saw.** A copy of that text in `examples/.cache/` is used even if the issue changed later. Without one the issue is fetched, and left out and counted if it was edited or deleted since. For many texts, put `GITHUB_TOKEN=$(gh auth token)` before the command, as for grading.
- One extra call per model comes first and is not measured. It loads the model, for up to five minutes, and stops the run if no answer comes.
