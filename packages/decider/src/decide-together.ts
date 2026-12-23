import { createHash } from "node:crypto";
import { type Decision, decide } from "./decide.ts";
import type { CodeList } from "./index.ts";

export type JointDecision = {
  /** The code both models gave, or 0: pass it up. */
  code: number;
  /** Why the code is 0. An abstention is any 0, whether the model chose it or failed to answer. */
  reason?: "disagreed" | "one-abstained" | "both-abstained";
  /** True for the share of agreed answers that a person should check. */
  check: boolean;
  /** In the order of `models`. */
  answers: [Decision, Decision];
  /** Set when both models look like the same family. */
  warning?: string;
};

// ponytail: goes by the name alone, so it misses relatives with different names (mistral and ministral, a renamed
// fine-tune). Let the caller state the family if that starts to matter.
const family = (model: string) => {
  const name = model.toLowerCase().replace(/^.*\//, "").replace(/^meta-/, "");
  return /^[a-z]+/.exec(name)?.[0] ?? name;
};

/** Asks two models the same question at once. Only a code they share stands; anything else comes back as 0. */
export async function decideTogether({
  models: [first, second],
  checkShare = 0.05,
  ...question
}: {
  text: string;
  codes: CodeList;
  models: [string, string];
  timeoutMs?: number;
  /** The share of agreed answers a person should check, from 0 to 1. */
  checkShare?: number;
}): Promise<JointDecision> {
  if (!(checkShare >= 0 && checkShare <= 1)) throw new RangeError("checkShare must be from 0 to 1");

  const answers = await Promise.all([
    decide({ ...question, model: first }),
    decide({ ...question, model: second })
  ]);
  const [a, b] = answers.map((answer) => answer.code) as [number, number];
  const shared = family(first);
  const rest = {
    answers,
    ...(shared === family(second) && {
      warning: `${first} and ${second} look like the same family (${shared}), so they share blind spots`
    })
  };

  if (a === 0 && b === 0) return { code: 0, reason: "both-abstained", check: false, ...rest };
  if (a === 0 || b === 0) return { code: 0, reason: "one-abstained", check: false, ...rest };
  if (a !== b) return { code: 0, reason: "disagreed", check: false, ...rest };

  // A number from 0 up to 1 that depends only on the text, so a rerun picks the same ones.
  const draw = createHash("sha256").update(question.text).digest().readUInt32BE() / 2 ** 32;
  return { code: a, check: draw < checkShare, ...rest };
}
