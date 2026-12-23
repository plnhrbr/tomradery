/** `pnpm score`: measures deciders against the grades people gave. See "Scoring" in the README. */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { fetchText, fingerprint, readExamples, readGrades } from "./grade.ts";
import { type CodeList, decide, type Decision, parseCodeList } from "./index.ts";

const LIST = "ticket-sorting.v1";
const Z = 1.96; // 95%
const WARM_UP_MS = 300_000;

/** A share or an average with its 95% interval. Without data only `n` is there; an average of one value has no interval. */
export type Measure = { n: number; count?: number; value?: number; low?: number; high?: number };

/** Wilson's interval: unlike the textbook one it stays honest for few examples and for 0% and 100%. */
export function share(count: number, n: number): Measure {
  if (!n) return { n };
  const p = count / n;
  const middle = p + Z ** 2 / (2 * n);
  const spread = Z * Math.sqrt((p * (1 - p)) / n + Z ** 2 / (4 * n ** 2));
  const scale = 1 + Z ** 2 / n;
  return { n, count, value: p, low: Math.max(0, (middle - spread) / scale), high: Math.min(1, (middle + spread) / scale) };
}

/** Mean with an interval on the log scale, so it never drops below 0. */
export function average(values: number[]): Measure {
  const n = values.length;
  if (!n) return { n };
  const value = values.reduce((a, b) => a + b, 0) / n;
  if (n === 1) return { n, value };
  const error = Math.sqrt(values.reduce((a, b) => a + (b - value) ** 2, 0) / (n - 1) / n);
  const factor = value ? Math.exp((Z * error) / value) : 1;
  return { n, value, low: value / factor, high: value * factor };
}

export type Price = { input: number; output: number };
/** One decider's answer to one example. `ms` and `cost` are missing when they are unknown or mean nothing. */
export type Answer = { code: number; reason?: string; ms?: number; cost?: number };

/** `price` is in dollars per million tokens. The time of a timeout or an unusable reply counts, or a slow decider would look fast. An error says nothing about speed. */
export const toAnswer = ({ code, reason, ms, tokens }: Decision, price?: Price): Answer => ({
  code,
  reason,
  ms: reason === "error" ? undefined : ms,
  cost: price && tokens && (tokens.input * price.input + tokens.output * price.output) / 1e6
});

const both = (a?: number, b?: number) => (a === undefined || b === undefined ? undefined : ([a, b] as const));

/** What two deciders say together: the code they share, or else 0. As if both were asked at once. */
export function pair(a: Answer[], b: Answer[]): Answer[] {
  return a.map((x, i) => {
    const y = b[i]!;
    const ms = both(x.ms, y.ms);
    const cost = both(x.cost, y.cost);
    const shared = x.code === y.code ? x.code : 0;
    return {
      code: shared,
      reason: shared ? undefined : x.code && y.code ? "disagreed" : "one or both said 0",
      ms: ms && Math.max(...ms),
      cost: cost && cost[0] + cost[1]
    };
  });
}

/** The code people gave most often. 0 is left out: it is not an answer. On a tie the lowest number wins. */
export function commonest(grades: number[]) {
  const counts = new Map<number, number>();
  for (const g of grades) if (g) counts.set(g, (counts.get(g) ?? 0) + 1);
  return [...counts].sort(([a, n], [b, m]) => m - n || a - b)[0]?.[0] ?? 0;
}

/** `grades` and `answers` go by example, in the same order. */
export function score(grades: number[], answers: Answer[], wins: number[]) {
  const answered = answers.filter((a) => a.code).length;
  const right = answers.filter((a, i) => a.code && a.code === grades[i]).length;
  const speed = average(answers.flatMap((a) => a.ms ?? []));
  const cost = average(answers.flatMap((a) => a.cost ?? []));
  const perMinute = (ms?: number) => (ms ? 60_000 / ms : undefined);
  const perThousand = (dollars?: number) => (dollars === undefined ? undefined : dollars * 1000);
  const zeros: Record<string, number> = {};
  for (const a of answers) if (!a.code) zeros[a.reason ?? "its own answer"] = (zeros[a.reason ?? "its own answer"] ?? 0) + 1;
  /** confused[the person's code][the decider's code] = how often */
  const confused: Record<number, Record<number, number>> = {};
  answers.forEach((a, i) => {
    const row = (confused[grades[i]!] ??= {});
    row[a.code] = (row[a.code] ?? 0) + 1;
  });
  return {
    missed: wins.map((code) => {
      const given = answers.filter((_, i) => grades[i] === code);
      return {
        code,
        missed: share(given.filter((a) => a.code && a.code !== code).length, given.length),
        passedUp: share(given.filter((a) => !a.code).length, given.length)
      };
    }),
    accuracy: share(right, answered),
    answeredZero: share(answers.length - answered, answers.length),
    zeros,
    decisionsPerMinute: { n: speed.n, value: perMinute(speed.value), low: perMinute(speed.high), high: perMinute(speed.low) } as Measure,
    costPerThousand: { n: cost.n, value: perThousand(cost.value), low: perThousand(cost.low), high: perThousand(cost.high) } as Measure,
    confused
  };
}

/**
 * Compares two deciders on the examples both answered. Only those where exactly one was right say anything
 * (McNemar's exact test): `p` is how often equally good deciders would differ at least this much by luck.
 */
export function compare(grades: number[], a: Answer[], b: Answer[]) {
  const shared = grades.flatMap((g, i) => (a[i]!.code && b[i]!.code ? [[a[i]!.code === g, b[i]!.code === g] as const] : []));
  const onlyA = shared.filter(([x, y]) => x && !y).length;
  const onlyB = shared.filter(([x, y]) => y && !x).length;
  const n = onlyA + onlyB;
  let term = 0.5 ** n;
  let tail = 0;
  for (let k = 0; k <= Math.min(onlyA, onlyB); k++) {
    tail += term;
    term *= (n - k) / (k + 1);
  }
  const p = Math.min(1, 2 * tail);
  return { n: shared.length, onlyA, onlyB, p, enough: p < 0.05 };
}

export type Run = {
  date: string;
  examples: { url: string; code: number }[];
  /** Why graded examples were left out, and how many. */
  left: Record<string, number>;
  /** One or two models, each with its answers in the order of `examples`. */
  models: { name: string; answers: Answer[] }[];
};

export function results({ examples, models }: Run, { wins }: CodeList) {
  const grades = examples.map((e) => e.code);
  const always = commonest(grades);
  const [a, b] = models;
  const deciders = [
    ...models,
    ...(a && b ? [{ name: "both together", answers: pair(a.answers, b.answers) }] : []),
    { name: `baseline: always ${always}`, answers: grades.map((): Answer => ({ code: always })) }
  ];
  return {
    deciders: deciders.map(({ name, answers }) => ({ name, ...score(grades, answers, wins) })),
    comparison: a && b && compare(grades, a.answers, b.answers)
  };
}

const percent = (x: number) => `${Math.round(100 * x)}%`;
const number = (x: number) => x.toFixed(x < 10 ? 1 : 0);
const dollars = (x: number) => `$${x.toFixed(4)}`;

function show({ n, count, value, low, high }: Measure, unit: (x: number) => string, none = "nothing to count (n = 0)") {
  if (value === undefined) return none;
  const interval = low === undefined || high === undefined ? "no interval" : `${unit(low)} to ${unit(high)}`;
  return `${unit(value)} (${interval}; ${count === undefined ? `n = ${n}` : `${count} of ${n}`})`;
}

const table = (head: string[], rows: string[][]) =>
  [head, head.map(() => "---"), ...rows].map((cells) => `| ${cells.join(" | ")} |`).join("\n");

export function report(run: Run, list: CodeList) {
  const { deciders, comparison } = results(run, list);
  const name = (code: number) => list.codes.find((c) => c.code === code)?.name ?? "not in the list";
  const left = Object.entries(run.left).map(([why, n]) => `${n} ${why}`);
  const [a, b] = run.models;
  const used = list.codes.map((c) => c.code);

  const parts = [
    `# Decider scores: ${list.list} v${list.version}`,
    `${run.date.slice(0, 10)}. Measured on ${run.examples.length} examples graded by a person.${left.length ? ` Left out: ${left.join(", ")}.` : ""}`,
    "Brackets hold the 95% interval, then the sample size.",
    "## The mistakes that matter most",
    "Missed: a person gave this code and the decider answered with another one. Passed up: it answered 0, so someone else still looks.",
    ...list.wins.map((code, i) =>
      [
        `### ${name(code)} (${code})`,
        table(
          ["Decider", "Missed", "Passed up"],
          deciders.map((d) => [d.name, show(d.missed[i]!.missed, percent), show(d.missed[i]!.passedUp, percent)])
        )
      ].join("\n\n")
    ),
    "## Overall",
    table(
      ["Decider", "Right when it answered", "Answered 0", "Decisions per minute", "Cost per 1,000 decisions"],
      deciders.map((d) => [
        d.name,
        show(d.accuracy, percent),
        show(d.answeredZero, percent),
        show(d.decisionsPerMinute, number, "not measured"),
        show(d.costPerThousand, dollars, "not known")
      ])
    ),
    `The baseline always answers ${name(commonest(run.examples.map((e) => e.code)))}, the code people gave most often. A decider that does no better is not worth asking.`,
    "Speed is for one question at a time. Timeouts and unusable replies count, because they take time too; calls that ended in an error do not. Cost needs prices and a server that reports tokens."
  ];

  if (a && b && comparison) {
    const { n, onlyA, onlyB, p, enough } = comparison;
    const better = onlyA > onlyB ? a.name : b.name;
    parts.push(
      "Both together means the code both models gave, or 0 when they differ. It is worked out from their separate answers, with the slower one's time and the cost of both.",
      `## ${a.name} or ${b.name}?`,
      `${enough ? `${better} was right more often.` : "**Too few examples to say which is better.**"} Both answered ${n} of the ${run.examples.length} examples. On ${onlyA} of those only ${a.name} was right, on ${onlyB} only ${b.name} (McNemar's exact test, p = ${p.toFixed(3)}; below 0.05 counts as a difference).`
    );
  }

  const zeros = deciders.flatMap((d) => Object.entries(d.zeros).map(([why, n]) => [d.name, why, String(n)]));
  if (zeros.length) parts.push("## Why they answered 0", table(["Decider", "Reason", "Times"], zeros));

  parts.push("## Which codes get confused", "Rows: the person's code. Columns: the decider's. Off the diagonal is a mistake or a 0.");
  for (const d of deciders.slice(0, -1)) {
    const rows = used.filter((code) => d.confused[code]);
    parts.push(
      `### ${d.name}`,
      table(["Person", ...used.map(String)], rows.map((r) => [`${r} ${name(r)}`, ...used.map((c) => String(d.confused[r]![c] ?? "·"))]))
    );
  }
  return `${parts.join("\n\n")}\n`;
}

const USAGE = "usage: pnpm score --models <a>[,<b>] [--prices <input>/<output>[,<input>/<output>]]";

/** Prices go by model, in the same order: dollars per million input and output tokens. */
export function options(args: string[]) {
  const { models: names, prices } = parseArgs({ args, options: { models: { type: "string" }, prices: { type: "string" } } }).values;
  const models = names?.split(",").map((m) => m.trim()) ?? [];
  if (!models.length || models.length > 2 || models.includes("") || new Set(models).size < models.length) throw new Error(USAGE);
  const priced = prices?.split(",").map((text): Price => {
    const [, input, output] = /^\s*(\d*\.?\d+)\/(\d*\.?\d+)\s*$/.exec(text) ?? [];
    if (!input || !output) throw new Error(USAGE);
    return { input: Number(input), output: Number(output) };
  });
  if (priced && priced.length !== models.length) throw new Error(`Give one price for each model.\n${USAGE}`);
  return models.map((name, i) => ({ name, price: priced?.[i] }));
}

async function main() {
  const models = options(process.argv.slice(2));
  const root = new URL("../../../examples/", import.meta.url);
  const list = parseCodeList(JSON.parse(readFileSync(new URL(`../codes/${LIST}.json`, import.meta.url), "utf8")));
  // ponytail: the first grader's word is the measure. Use what both agreed on once a second grader has done enough.
  const grades = readGrades(new URL(`grades/${LIST}.first.jsonl`, root));
  const examples = new Map(readExamples(new URL(`${LIST}.jsonl`, root)).map((e) => [e.url, e]));

  const left: Record<string, number> = {};
  const graded: { url: string; code: number; text: string }[] = [];
  for (const { url, code, text: print, list: name, version } of grades) {
    const example = name === list.list && version === list.version ? examples.get(url) : undefined;
    const text = example && (await fetchText(example, new URL(".cache/", root)));
    const why = !example
      ? "graded under another list or set"
      : text === undefined
        ? "gone from GitHub"
        : fingerprint(text) !== print
          ? "edited since, with no copy of the graded text"
          : undefined;
    if (why) left[why] = (left[why] ?? 0) + 1;
    else graded.push({ url, code, text: text! });
  }
  if (!graded.length) throw new Error("No graded examples to measure against. A person grades them with: pnpm grade");

  const run: Run = { date: new Date().toISOString(), examples: graded.map(({ url, code }) => ({ url, code })), left, models: [] };
  // One model after the other, so a local server does not swap models between questions.
  for (const { name, price } of models) {
    // The first call loads the model, which can take minutes, and shows whether it can be reached at all. It is not measured.
    const { reason, detail } = await decide({ text: graded[0]!.text, codes: list, model: name, timeoutMs: WARM_UP_MS });
    if (reason === "error" || reason === "timeout") throw new Error(`${name}: ${detail ?? "no answer to the first call"}`);
    const answers: Answer[] = [];
    for (const { text } of graded) {
      answers.push(toAnswer(await decide({ text, codes: list, model: name }), price));
      if (process.stderr.isTTY) process.stderr.write(`\r${name}: ${answers.length} of ${graded.length}`);
    }
    if (process.stderr.isTTY) process.stderr.write("\n");
    run.models.push({ name, answers });
  }

  const folder = new URL("scores/", root);
  mkdirSync(folder, { recursive: true });
  const base = `${LIST}.${run.date.slice(0, 19).replaceAll(":", "-")}`;
  const files = { md: report(run, list), json: `${JSON.stringify({ list: list.list, version: list.version, prices: models, ...run, ...results(run, list) }, null, 2)}\n` };
  for (const [ending, content] of Object.entries(files)) {
    const file = new URL(`${base}.${ending}`, folder);
    writeFileSync(file, content);
    console.log(file.pathname);
  }
}

if (import.meta.main)
  main().catch((error: Error) => {
    console.error(error.message);
    process.exit(1);
  });
