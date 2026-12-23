import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test, vi } from "vitest";
import {
  agreement, answer, begin, type Example, fetchText, type Grade, gradesOf, readExamples, readGrades, saveGrades, undo, wrap
} from "./grade";

const folder = () => pathToFileURL(`${mkdtempSync(join(tmpdir(), "grade-"))}/`);
const example = (number: number): Example => ({ repo: "o/r", number, url: `https://github.com/o/r/issues/${number}` });
const grade = (number: number, code: number, version = 1): Grade => ({
  url: example(number).url, text: "0123456789abcdef", code, list: "ticket-sorting", version, date: "2026-12-23"
});

test("the published set names 500 different public issues, copies no text and never changes", () => {
  const examples = readExamples(new URL("../../../examples/ticket-sorting.v1.jsonl", import.meta.url));
  expect(examples).toHaveLength(500);
  expect(new Set(examples.map((e) => e.url)).size).toBe(500);
  for (const e of examples) expect(e).toEqual({ ...e, url: `https://github.com/${e.repo}/issues/${e.number}` });
  expect(createHash("sha256").update(JSON.stringify(examples)).digest("hex")).toBe("e54ab20d779a46fad3687c94c4ece64199e5ebea54efcdc99ababbd4d5fb5bbb");
});

test("every answer survives a restart; skips come back and undo reaches earlier sittings", () => {
  const file = new URL("grades/first.jsonl", folder());
  const examples = [1, 2, 3].map(example);
  const sitting = begin(examples, readGrades(file));
  answer(sitting, grade(1, 4));
  answer(sitting);
  answer(sitting, grade(3, 1));
  saveGrades(file, gradesOf(sitting));

  const next = begin(examples, readGrades(file));
  expect(gradesOf(next)).toEqual([grade(1, 4), grade(3, 1)]);
  expect(next.todo).toEqual([example(2).url]);
  undo(next);
  expect(gradesOf(next)).toEqual([grade(1, 4)]);
  expect(next.todo).toEqual([example(3).url, example(2).url]);
  answer(next);
  undo(next);
  expect(next.todo[0]).toBe(example(3).url);
});

test("undo still works when everything is graded", () => {
  const sitting = begin([example(1)], [grade(1, 1)]);
  expect(sitting.todo).toEqual([]);
  undo(sitting);
  expect(sitting).toEqual({ past: [], todo: [example(1).url] });
});

test("a grades file with a name or a broken line is refused, not overwritten", () => {
  const file = new URL("first.jsonl", folder());
  for (const bad of [JSON.stringify({ ...grade(2, 1), name: "x" }), '{"url":']) {
    writeFileSync(file, `${JSON.stringify(grade(1, 1))}\n${bad}\n`);
    expect(() => readGrades(file)).toThrow("first.jsonl:2");
  }
});

test("agreement counts only examples both graded with the same text and list version", () => {
  const first = [grade(1, 1), grade(2, 2), grade(3, 3), grade(4, 4)];
  expect(agreement(first, [grade(2, 2), grade(3, 0), grade(4, 4, 2), { ...grade(1, 1), text: "f".repeat(16) }, grade(5, 1)])).toEqual({ both: 2, same: 1 });
  expect(agreement(first, [])).toEqual({ both: 0, same: 0 });
});

test("a text is fetched once, then read from the cache; a missing issue is not an error", async () => {
  const cache = new URL("cache/", folder());
  const get = vi.fn<typeof fetch>(async () => Response.json({ title: "Title", body: null }));
  expect(await fetchText(example(1), cache, get)).toBe("Title");
  expect(await fetchText(example(1), cache, get)).toBe("Title");
  expect(get).toHaveBeenCalledTimes(1);
  expect(readFileSync(new URL("o__r__1.txt", cache), "utf8")).toBe("Title");
  expect(await fetchText(example(2), cache, async () => new Response("", { status: 404 }))).toBeUndefined();
  await expect(fetchText(example(2), cache, async () => new Response("", { status: 403 }))).rejects.toThrow("hourly limit");
});

test("wrap breaks at words and drops control characters", () => {
  expect(wrap("one two three\r\n\nabcdefghij", 8)).toEqual(["one two", "three", "", "abcdefgh", "ij"]);
  expect(wrap("a\x1b[2Jb\x9bc", 80)).toEqual(["a[2Jbc"]);
});
