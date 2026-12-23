import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { parseCodeList } from "./index";
import { type Answer, average, commonest, compare, options, pair, report, results, type Run, score, share, toAnswer } from "./score";

const list = parseCodeList(JSON.parse(readFileSync(new URL("../codes/ticket-sorting.v1.json", import.meta.url), "utf8")));
const says = (...codes: number[]): Answer[] => codes.map((code) => ({ code }));
const times = (n: number, code: number) => Array<number>(n).fill(code);

test("a share has Wilson's 95% interval", () => {
  const eight = share(8, 10);
  expect(eight).toMatchObject({ n: 10, count: 8, value: 0.8 });
  expect(eight.low).toBeCloseTo(0.4902, 3);
  expect(eight.high).toBeCloseTo(0.9433, 3);
  expect(share(0, 10).low).toBe(0);
  expect(share(0, 10).high).toBeCloseTo(0.2775, 3);
  expect(share(10, 10).high).toBe(1);
  expect(share(0, 0)).toEqual({ n: 0 });
});

test("an average has an interval that stays above 0", () => {
  const mean = average([100, 300]); // standard error 100
  expect(mean).toMatchObject({ n: 2, value: 200 });
  expect(mean.low).toBeCloseTo(200 / Math.exp(0.98));
  expect(mean.high).toBeCloseTo(200 * Math.exp(0.98));
  expect(average([0, 0])).toEqual({ n: 2, value: 0, low: 0, high: 0 });
  expect(average([5])).toEqual({ n: 1, value: 5 });
  expect(average([])).toEqual({ n: 0 });
});

test("a score counts accuracy only when answered, and a 0 is no miss", () => {
  //               right wrong 0  missed 8, passed up 8, missed 6, wrong: a person passed it up
  const grades = [1, 2, 1, 8, 8, 6, 0];
  const s = score(grades, says(1, 1, 0, 1, 0, 8, 3), list.wins);
  expect(s.accuracy).toMatchObject({ count: 1, n: 5 });
  expect(s.answeredZero).toMatchObject({ count: 2, n: 7 });
  expect(s.missed).toMatchObject([
    { code: 8, missed: { count: 1, n: 2 }, passedUp: { count: 1, n: 2 } },
    { code: 6, missed: { count: 1, n: 1 }, passedUp: { count: 0, n: 1 } }
  ]);
  expect(s.confused).toEqual({ 0: { 3: 1 }, 1: { 0: 1, 1: 1 }, 2: { 1: 1 }, 6: { 8: 1 }, 8: { 0: 1, 1: 1 } });
  expect(s.zeros).toEqual({ "its own answer": 2 });
});

test("speed and cost leave out what was not measured", () => {
  const price = { input: 1, output: 10 };
  const decision = { code: 1, model: "a", ms: 500 };
  const answers = [
    toAnswer({ ...decision, tokens: { input: 1000, output: 100 } }, price), // $0.002
    toAnswer({ ...decision, ms: 1500 }, price),
    toAnswer({ ...decision, code: 0, ms: 1, reason: "error" }, price)
  ];
  const s = score([1, 1, 1], answers, []);
  expect(s.decisionsPerMinute).toMatchObject({ n: 2, value: 60 });
  expect(s.decisionsPerMinute.low).toBeLessThan(60);
  expect(s.decisionsPerMinute.high).toBeGreaterThan(60);
  expect(s.costPerThousand.n).toBe(1);
  expect(s.costPerThousand.value).toBeCloseTo(2);
  expect(s.zeros).toEqual({ error: 1 });
  expect(toAnswer({ ...decision, code: 0, reason: "timeout" }).ms).toBe(500);
  expect(toAnswer({ ...decision, tokens: { input: 1, output: 1 } }).cost).toBeUndefined();
});

test("a pair keeps what both say, takes the slower time and pays for both", () => {
  const a: Answer[] = [{ code: 1, ms: 10, cost: 1 }, { code: 1, ms: 10 }, { code: 1 }, { code: 0 }];
  const b: Answer[] = [{ code: 1, ms: 30, cost: 2 }, { code: 2, ms: 5, cost: 2 }, { code: 0, ms: 5 }, { code: 0 }];
  expect(pair(a, b)).toEqual([
    { code: 1, ms: 30, cost: 3 },
    { code: 0, ms: 10, reason: "disagreed" },
    { code: 0, reason: "one or both said 0" },
    { code: 0, reason: "one or both said 0" }
  ]);
});

test("the commonest code is never 0, and a tie goes to the lowest", () => {
  expect(commonest([0, 0, 0, 2, 2, 1, 1, 3])).toBe(1);
  expect(commonest([0])).toBe(0);
});

test("two deciders differ only when luck is unlikely", () => {
  // 5 to 0 could be luck (p = 0.0625), 6 to 0 hardly (p = 0.03125). The last example has no answer from b.
  const six = compare(times(8, 1), says(...times(8, 1)), says(...times(6, 2), 1, 0));
  expect(six).toEqual({ n: 7, onlyA: 6, onlyB: 0, p: 0.03125, enough: true });
  expect(compare(times(5, 1), says(...times(5, 1)), says(...times(5, 2)))).toMatchObject({ p: 0.0625, enough: false });
  expect(compare([1, 1, 1], says(1, 1, 2), says(2, 2, 1)).p).toBe(1); // 2 to 1
  expect(compare([1], says(1), says(1))).toMatchObject({ onlyA: 0, onlyB: 0, p: 1, enough: false });
});

const run = (n: number): Run => ({
  date: "2026-12-23T10:00:00.000Z",
  examples: [...times(n, 1), 8, 6].map((code, i) => ({ url: `https://github.com/o/r/issues/${i}`, code })),
  left: { "gone from GitHub": 2 },
  models: [
    { name: "good", answers: says(...times(n, 1), 8, 0) },
    { name: "poor", answers: says(...times(n, 2), 1, 6) }
  ]
});

test("the report puts the worst mistakes first and says when it cannot compare", () => {
  const few = report(run(3), list);
  const order = ["touches customer data (8)", "needs a person (6)", "## Overall", "## good or poor?", "## Which codes"].map((t) => few.indexOf(t));
  expect(order).toEqual([...order].sort((a, b) => a - b));
  expect(order).not.toContain(-1);
  expect(few).toContain("Left out: 2 gone from GitHub.");
  expect(few).toContain("| poor | 100% (21% to 100%; 1 of 1) | 0% (0% to 79%; 0 of 1) |");
  expect(few).toContain("Too few examples to say which is better.");
  expect(report(run(9), list)).toContain("good was right more often.");
});

test("two models bring a pair and a baseline, one model only the baseline", () => {
  const two = run(3);
  const names = (r: Run) => results(r, list).deciders.map((d) => d.name);
  expect(names(two)).toEqual(["good", "poor", "both together", "baseline: always 1"]);
  const one = { ...two, models: two.models.slice(0, 1) };
  expect(names(one)).toEqual(["good", "baseline: always 1"]);
  expect(report(one, list)).not.toContain("both together");
});

test("models and prices are read in order, and nonsense is refused", () => {
  expect(options(["--models", "a:8b, x/b", "--prices", "0.1/.4,0/0"])).toEqual([
    { name: "a:8b", price: { input: 0.1, output: 0.4 } },
    { name: "x/b", price: { input: 0, output: 0 } }
  ]);
  expect(options(["--models", "a"])).toEqual([{ name: "a", price: undefined }]);
  for (const bad of [[], ["--models", ""], ["--models", "a,a"], ["--models", "a,b,c"], ["--models", "a", "--prices", "1"], ["--models", "a,b", "--prices", "1/2"]])
    expect(() => options(bad)).toThrow("usage");
});
