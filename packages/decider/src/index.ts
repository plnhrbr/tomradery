import { z } from "zod";

export { type Decision, decide, type Reason } from "./decide.ts";
export { decideTogether, type JointDecision } from "./decide-together.ts";

/** Code 0 has this name in every list. */
export const PASS_IT_UP = "not mine: pass it up";

// ponytail: a word list, not understanding. It refuses some innocent wording ("may", "allow") and
// misses a grant phrased in new words, so a person still reads every new list. Add words as they turn up.
const GRANTS =
  /\b(approv\w*|allow(s|ed|ing)?|permit(s|ted|ting)?|permission\w*|authori[sz]\w*|grant(s|ed|ing)?|accept(s|ed|ing|able)?|clear(ed|ance)|may|lgtm|sign(s|ed|ing)?[ -]?off|go(es)?[ -]ahead|green[ -]?light\w*|good to go|(safe|ok|okay|fine|free|ready) to|can (now )?(be )?(start|merge|ship|deploy|release|publish|run|proceed|skip)\w*|(no|without|skip\w*) (a |the |any |further )?(review|check|question)\w*)\b/i;

const text = z
  .string()
  .trim()
  .min(1)
  .refine((s) => !GRANTS.test(s), "a code sorts work; its wording must not grant permission or approve anything");

const code = z.strictObject({
  code: z.int().min(0).max(255),
  name: text,
  meaning: text,
  example: text
});

const codeList = z
  .strictObject({
    list: z.string().min(1),
    version: z.int().min(1),
    /** How to choose when more than one code fits. */
    rule: text,
    /** Codes that beat all others when they fit, strongest first. */
    wins: z.array(z.int()),
    codes: z.array(code)
  })
  .superRefine(({ codes, wins }, ctx) => {
    const refuse = (message: string) => ctx.addIssue({ code: "custom", message });
    const numbers = new Set<number>();
    const names = new Set<string>();
    for (const c of codes) {
      const name = c.name.toLowerCase();
      if (numbers.has(c.code)) refuse(`duplicate number ${c.code}`);
      if (names.has(name)) refuse(`duplicate name "${c.name}"`);
      numbers.add(c.code);
      names.add(name);
    }
    if (codes.find((c) => c.code === 0)?.name !== PASS_IT_UP) refuse(`code 0 must exist and be named "${PASS_IT_UP}"`);
    for (const w of wins) if (!numbers.has(w)) refuse(`"wins" names ${w}, which is not in the list`);
  });

export type CodeList = z.infer<typeof codeList>;

/** Returns the list, or throws an error that names everything wrong with it. */
export function parseCodeList(input: unknown): CodeList {
  return codeList.parse(input);
}

/** Numbers that `next` uses for something else than `earlier` did. Leaving a number out is fine; so is a new example. */
export function reusedNumbers(earlier: CodeList, next: CodeList): number[] {
  return next.codes
    .filter((n) => earlier.codes.some((e) => e.code === n.code && (e.name !== n.name || e.meaning !== n.meaning)))
    .map((n) => n.code);
}
