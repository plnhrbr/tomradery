/** `pnpm grade`: a person grades the public examples, one key per answer. See "Grading" in the README. */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { type CodeList, parseCodeList } from "./index.ts";

const LIST = "ticket-sorting.v1";

const line = z.strictObject({
  repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/),
  number: z.int().min(1),
  url: z.url()
});
export type Example = z.infer<typeof line>;

/** Strict on purpose: a grade never says who gave it. */
const grade = z.strictObject({
  url: z.url(),
  /** Fingerprint of the text that was graded: issues can be edited later. */
  text: z.string().regex(/^[0-9a-f]{16}$/),
  code: z.int().min(0).max(255),
  list: z.string(),
  version: z.int().min(1),
  date: z.iso.date()
});
export type Grade = z.infer<typeof grade>;

function readLines<T>(file: URL, schema: z.ZodType<T>): T[] {
  return readFileSync(file, "utf8").split("\n").flatMap((text, i) => {
    if (!text.trim()) return [];
    try {
      return [schema.parse(JSON.parse(text))];
    } catch (cause) {
      throw new Error(`${file.pathname}:${i + 1} is not valid`, { cause });
    }
  });
}

export const readExamples = (file: URL) => readLines(file, line);
export const readGrades = (file: URL) => (existsSync(file) ? readLines(file, grade) : []);

// ponytail: rewrites the whole file, so two terminals grading as the same grader overwrite each other. Lock it if that happens.
export function saveGrades(file: URL, grades: Grade[]) {
  mkdirSync(new URL(".", file), { recursive: true });
  const next = new URL(`${file.href}.tmp`);
  writeFileSync(next, grades.map((g) => `${JSON.stringify(g)}\n`).join(""));
  renameSync(next, file);
}

/** One grader's work. `past` holds answers and skips, newest last. */
export interface Sitting {
  past: { url: string; grade?: Grade }[];
  todo: string[];
}

export function begin(examples: Example[], grades: Grade[]): Sitting {
  const graded = new Set(grades.map((g) => g.url));
  return {
    past: grades.map((g) => ({ url: g.url, grade: g })),
    todo: examples.map((e) => e.url).filter((url) => !graded.has(url))
  };
}

/** Moves on from the current example. Without a grade it is a skip: the example comes back in the next sitting. */
export function answer(sitting: Sitting, given?: Grade) {
  const url = sitting.todo.shift();
  if (url) sitting.past.push({ url, grade: given });
}

/** Takes back the last answer or skip, also one from an earlier sitting. */
export function undo(sitting: Sitting) {
  const last = sitting.past.pop();
  if (last) sitting.todo.unshift(last.url);
}

export const gradesOf = (sitting: Sitting) => sitting.past.flatMap((p) => p.grade ?? []);

export const fingerprint = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 16);

/** How often two graders gave the same code to the same text under the same list version. */
export function agreement(a: Grade[], b: Grade[]) {
  const question = (g: Grade) => `${g.version} ${g.text} ${g.url}`;
  const other = new Map(b.map((g) => [question(g), g.code]));
  const both = a.filter((g) => other.has(question(g)));
  return { both: both.length, same: both.filter((g) => other.get(question(g)) === g.code).length };
}

/** The example's title and text, from the cache or else from GitHub. Undefined when the issue no longer exists. */
export async function fetchText({ repo, number }: Example, cache: URL, get: typeof fetch = fetch) {
  const file = new URL(`${repo.replace("/", "__")}__${number}.txt`, cache);
  if (existsSync(file)) return readFileSync(file, "utf8");
  const token = process.env.GITHUB_TOKEN;
  const response = await get(`https://api.github.com/repos/${repo}/issues/${number}`, {
    headers: token ? { authorization: `Bearer ${token}` } : {},
    signal: AbortSignal.timeout(20_000)
  });
  if (response.status === 404 || response.status === 410) return undefined;
  if (response.status === 403 || response.status === 429)
    throw new Error("GitHub's hourly limit is used up. Wait, or raise it by setting GITHUB_TOKEN=$(gh auth token) for this command");
  if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
  const issue = z.object({ title: z.string(), body: z.string().nullable() }).parse(await response.json());
  const text = `${issue.title}\n\n${issue.body ?? ""}`.trim();
  mkdirSync(cache, { recursive: true });
  writeFileSync(file, text);
  return text;
}

/** Splits text into screen lines. Drops control characters: a stranger's text must not steer the terminal. */
export function wrap(text: string, columns: number): string[] {
  const words = new RegExp(`.{1,${columns}}(\\s|$)|.{1,${columns}}`, "gu");
  return text
    .replace(/\t/g, "  ")
    .replace(/(?!\n)\p{Cc}/gu, "")
    .split("\n")
    .flatMap((l) => l.match(words)?.map((part) => part.trimEnd()) ?? [""]);
}

const bold = (text: string) => `\x1b[1m${text}\x1b[22m`;
const dim = (text: string) => `\x1b[2m${text}\x1b[22m`;
const CLEAR = "\x1b[2J\x1b[3J\x1b[H";

function draw(text: string, url: string, list: CodeList, status: string, full: boolean) {
  // Some terminals report a size of 0.
  const columns = process.stdout.columns || 80;
  const rows = process.stdout.rows || 24;
  const [title = "", ...body] = wrap(text, columns);
  const codes = list.codes.flatMap((c) => wrap(`${c.code}  ${c.name}: ${c.meaning}`, columns));
  const wins = `If ${list.wins.join(" or ")} fits, it beats the others; the first named is strongest.`;
  const keys = "s skip   u undo   m whole text   q quit";
  const room = Math.max(5, rows - codes.length - 8);
  const shown = full || body.length <= room ? body : [...body.slice(0, room - 1), dim(`… ${body.length - room + 1} more lines: m`)];
  console.log(`${CLEAR}${dim(`${status}   ${url}`)}\n${bold(title)}`);
  console.log(`${shown.join("\n")}\n\n${codes.join("\n")}\n${dim(wins)}\n\n${dim(keys)}`);
}

async function main() {
  const root = new URL("../../../examples/", import.meta.url);
  const second = process.argv.includes("--second");
  const gradesFile = (who: string) => new URL(`grades/${LIST}.${who}.jsonl`, root);
  const file = gradesFile(second ? "second" : "first");
  const list = parseCodeList(JSON.parse(readFileSync(new URL(`../codes/${LIST}.json`, import.meta.url), "utf8")));
  // ponytail: one digit, one key. A list with codes above 9 needs letters.
  if (list.codes.some((c) => c.code > 9)) throw new Error("pnpm grade handles codes 0 to 9 only");
  const examples = readExamples(new URL(`${LIST}.jsonl`, root));
  const sitting = begin(examples, readGrades(file));

  const { stdin } = process;
  if (!stdin.isTTY) throw new Error("pnpm grade needs a terminal");

  const finish = () => {
    console.log(`\n${gradesOf(sitting).length} of ${examples.length} graded, saved in ${file.pathname}`);
    const { both, same } = agreement(gradesOf(sitting), readGrades(gradesFile(second ? "first" : "second")));
    if (both) console.log(`Both graders graded ${both} of these. They agreed on ${same} (${Math.round((100 * same) / both)}%).`);
    process.exit(0);
  };

  // Keys pressed while nothing is on screen are dropped, so nobody grades a text they have not seen.
  let press: ((key: string) => void) | undefined;
  stdin.setRawMode(true).setEncoding("utf8").on("data", (key: string) => {
    if (key === "\x03") finish();
    press?.(key);
  });

  let note = second ? "Second grader." : "";
  let full = false;
  for (;;) {
    const url = sitting.todo[0];
    const example = examples.find((e) => e.url === url);
    const text = example && (await fetchText(example, new URL(".cache/", root)));
    if (url && text === undefined) {
      sitting.todo.shift();
      note = "Passed over one that is gone.";
      continue;
    }
    if (url && text) draw(text, url, list, `${gradesOf(sitting).length}/${examples.length} ${note}`, full);
    else console.log(`${CLEAR}${note} Nothing left to grade in this sitting.\n\n${dim("u undo   q quit")}`);
    const key = await new Promise<string>((resolve) => (press = resolve));
    press = undefined;
    const code = list.codes.find((c) => String(c.code) === key);
    if (code && url && text) {
      const date = new Date().toISOString().slice(0, 10);
      answer(sitting, { url, text: fingerprint(text), code: code.code, list: list.list, version: list.version, date });
      note = `Saved: ${code.name}.`;
    } else if (key === "s") {
      answer(sitting);
      note = "Skipped.";
    } else if (key === "u") {
      undo(sitting);
      note = "Went back one.";
    } else if (key === "m") {
      full = !full;
      continue;
    } else if (key === "q") {
      break;
    } else {
      continue;
    }
    full = false;
    saveGrades(file, gradesOf(sitting));
  }
  finish();
}

if (import.meta.main)
  main().catch((error: Error) => {
    console.error(`\n${error.message}`);
    process.exit(1);
  });
