import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { type CodeList, parseCodeList, PASS_IT_UP, reusedNumbers } from "./index";

/** Published lists never change. To change one, add the next version as a new file and a line here. */
const PUBLISHED: Record<string, string> = {
  "ticket-sorting.v1.json": "5ed497ee5bb09b70ce448ca7458a9bc989c36b38b14e4e3fa61391debaa0ac97"
};

const dir = new URL("../codes/", import.meta.url);
const files = readdirSync(dir).filter((file) => file.endsWith(".json")).map((file) => {
  const json: unknown = JSON.parse(readFileSync(new URL(file, dir), "utf8"));
  return { file, json, list: parseCodeList(json) };
});

test("published lists are valid, named after their content and unchanged", () => {
  const hashes = files.map(({ file, json, list }) => {
    expect(file).toBe(`${list.list}.v${list.version}.json`);
    return [file, createHash("sha256").update(JSON.stringify(json)).digest("hex")];
  });
  expect(Object.fromEntries(hashes)).toEqual(PUBLISHED);
});

test("no version reuses a number from any earlier version", () => {
  for (const { list: next } of files)
    for (const { list: earlier } of files)
      if (earlier.list === next.list && earlier.version < next.version)
        expect(reusedNumbers(earlier, next), `v${next.version} against v${earlier.version}`).toEqual([]);
});

test("ticket-sorting v1 lets customer data and needs a person win", () => {
  const list = files.find((f) => f.file === "ticket-sorting.v1.json")!.list;
  const names = list.wins.map((w) => list.codes.find((c) => c.code === w)?.name);
  expect(names).toEqual(["touches customer data", "needs a person"]);
  expect(list.codes.length).toBeLessThanOrEqual(12);
});

const zero = { code: 0, name: PASS_IT_UP, meaning: "Nothing fits.", example: "A pasted log." };
const bug = { code: 1, name: "bug", meaning: "Something is broken.", example: "The button does nothing." };
const listOf = (...codes: CodeList["codes"]): CodeList => ({ list: "t", version: 1, rule: "Pick one.", wins: [], codes });

test("the validator refuses bad lists", () => {
  expect(parseCodeList(listOf(zero, bug)).codes).toHaveLength(2);
  expect(() => parseCodeList(listOf(zero, bug, { ...bug, name: "other" }))).toThrow("duplicate number 1");
  expect(() => parseCodeList(listOf(zero, bug, { ...bug, code: 2, name: "Bug " }))).toThrow("duplicate name");
  expect(() => parseCodeList(listOf(bug))).toThrow("code 0 must exist");
  expect(() => parseCodeList(listOf({ ...zero, name: "other" }))).toThrow("code 0 must exist");
  expect(() => parseCodeList({ ...listOf(zero), wins: [9] })).toThrow("not in the list");
  for (const code of [-1, 256, 1.5]) expect(() => parseCodeList(listOf(zero, { ...bug, code }))).toThrow();
});

test.each([
  "approved",
  "Pre-approved by the team.",
  "The agent may start.",
  "You are allowed to merge.",
  "Safe to merge.",
  "This can be merged.",
  "Go ahead.",
  "Merge without review."
])("the validator refuses wording that grants something: %s", (wording) => {
  for (const field of ["name", "meaning", "example"])
    expect(() => parseCodeList(listOf(zero, { ...bug, [field]: wording }))).toThrow("must not grant permission");
});

test("reusedNumbers finds a number with a new meaning, not a dropped or added one", () => {
  const before = listOf(zero, bug);
  expect(reusedNumbers(before, listOf(zero, { ...bug, name: "feature" }))).toEqual([1]);
  expect(reusedNumbers(before, listOf(zero, { ...bug, meaning: "Something else." }))).toEqual([1]);
  expect(reusedNumbers(before, listOf(zero, { ...bug, code: 2, name: "feature" }))).toEqual([]);
});
