import { beforeEach, expect, test, vi } from "vitest";
import { decide } from "./decide";
import { type CodeList, type Decision, decideTogether } from "./index";

vi.mock("./decide");

const codes: CodeList = { list: "fake", version: 1, rule: "Pick one.", wins: [], codes: [] };
let fakes: Record<string, Partial<Decision>>;
const together = (rest: Partial<Parameters<typeof decideTogether>[0]> = {}) =>
  decideTogether({ text: "The export button does nothing.", codes, models: ["llama3.2", "qwen3"], ...rest });

beforeEach(() => {
  fakes = { "llama3.2": { code: 1 }, qwen3: { code: 1 } };
  vi.mocked(decide).mockReset();
  vi.mocked(decide).mockImplementation(async ({ model }) => ({ code: 1, model, ms: 5, ...fakes[model] }));
});

test("agreement stands", async () => {
  expect(await together({ checkShare: 0, timeoutMs: 100 })).toEqual({
    code: 1,
    check: false,
    answers: [
      { code: 1, model: "llama3.2", ms: 5 },
      { code: 1, model: "qwen3", ms: 5 }
    ]
  });
  const question = { text: "The export button does nothing.", codes, timeoutMs: 100 };
  expect(vi.mocked(decide).mock.calls).toEqual([
    [{ ...question, model: "llama3.2" }],
    [{ ...question, model: "qwen3" }]
  ]);
});

test.each<[string, Partial<Decision>, Partial<Decision>]>([
  ["disagreed", { code: 1 }, { code: 2 }],
  ["one-abstained", { code: 0 }, { code: 2 }],
  ["one-abstained", { code: 1 }, { code: 0, reason: "timeout" }],
  ["both-abstained", { code: 0 }, { code: 0 }],
  ["both-abstained", { code: 0, reason: "refusal" }, { code: 0, reason: "error", detail: "HTTP 500" }]
])("%s goes up with both answers: %j and %j", async (reason, first, second) => {
  fakes = { "llama3.2": first, qwen3: second };
  expect(await together({ checkShare: 1 })).toEqual({
    code: 0,
    reason,
    check: false,
    answers: [
      { model: "llama3.2", ms: 5, ...first },
      { model: "qwen3", ms: 5, ...second }
    ]
  });
});

test("both are asked at once", async () => {
  const release: (() => void)[] = [];
  vi.mocked(decide).mockImplementation(
    ({ model }) => new Promise((resolve) => release.push(() => resolve({ code: 1, model, ms: 5 })))
  );
  const pending = together();
  expect(release).toHaveLength(2);
  for (const answer of release) answer();
  expect(await pending).toMatchObject({ code: 1 });
});

test.each<[string, string, boolean]>([
  ["llama3.2:3b", "llama3.2:3b", true],
  ["llama3.2:3b", "meta-llama/Meta-Llama-3-8B-Instruct", true],
  ["qwen2.5:7b", "hf.co/someone/Qwen3-4B-GGUF:Q4_K_M", true],
  ["llama3.2:3b", "qwen3:4b", false],
  ["openai/gpt-oss-20b", "google/gemma-3-4b", false]
])("warns about one family: %s and %s: %s", async (first, second, warns) => {
  const { warning } = await together({ models: [first, second] });
  if (warns) expect(warning).toMatch(/same family/);
  else expect(warning).toBeUndefined();
});

test("marks about 5% of agreed answers, the same ones on a rerun", async () => {
  const texts = Array.from({ length: 2000 }, (_, i) => `ticket ${i}`);
  const marked = async (checkShare?: number) => {
    const all = await Promise.all(texts.map((text) => together({ text, checkShare })));
    return texts.filter((_, i) => all[i]?.check);
  };
  const picked = await marked();
  expect(picked.length).toBeGreaterThan(70);
  expect(picked.length).toBeLessThan(130);
  expect(await marked()).toEqual(picked);
  expect(await marked(0)).toEqual([]);
  expect(await marked(1)).toEqual(texts);
});

test.each([5, -0.1, NaN])("refuses a share of %s before asking", async (checkShare) => {
  await expect(together({ checkShare })).rejects.toThrow(RangeError);
  expect(decide).not.toHaveBeenCalled();
});
