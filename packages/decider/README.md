# Decider

A decider is a small, cheap model that answers one question with one number. It picks the number from a published list, so everyone can look up what an answer means and count how often it was right.

The first list, [`codes/ticket-sorting.v1.json`](codes/ticket-sorting.v1.json), sorts a new ticket: is it a bug, a feature, a question, too vague to start?

## How a list works

- Each code has a number from 0 to 255, a short name, one plain sentence and one example.
- **0 always means "not mine: pass it up".** A decider that is unsure says 0, and someone else looks.
- The codes under `wins` beat all others when they fit, the first one strongest. For tickets these are "touches customer data" and "needs a person".
- **A code sorts work. It never gives permission.** No number means "yes, do it".

## Changing a list

A published list never changes, because old answers must keep their meaning. To change one:

1. Copy the file to the next version, for example `ticket-sorting.v2.json`, and raise `version` in it.
2. Give every new or reworded code a number that no earlier version used. You can drop a code, but its number stays taken. Only the example can change under the same number.
3. Add the new file to `PUBLISHED` in `src/index.test.ts`. The failing test prints the value to use.

`pnpm test` refuses a list with a number or name used twice, a missing 0, a number reused from an earlier version, or wording that gives permission or approves something. That last check looks for known words, so read new wording yourself too.
