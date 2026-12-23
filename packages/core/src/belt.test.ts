import { expect, test } from "vitest";
import { PER_PASS, queueOnBelt } from "./index";

test("a short queue stands on a straight belt, head at the station", () => {
  expect(queueOnBelt(0)).toEqual({ passes: 1, slots: [] });
  expect(queueOnBelt(2)).toEqual({ passes: 1, slots: [{ pass: 0, back: 0 }, { pass: 0, back: 1 }] });
  expect(queueOnBelt(PER_PASS).passes).toBe(1);
});

test("a long queue folds the belt and never breaks or overlaps", () => {
  const { passes, slots } = queueOnBelt(300);
  expect(passes % 2).toBe(1);
  expect(passes * PER_PASS).toBeGreaterThanOrEqual(300);
  expect(new Set(slots.map((s) => `${s.pass} ${s.back}`)).size).toBe(300);
  // Each item stands right behind the one before it, round the folds too.
  for (let i = 1; i < slots.length; i++) {
    expect(Math.abs(slots[i].pass - slots[i - 1].pass) + Math.abs(slots[i].back - slots[i - 1].back)).toBe(1);
  }
});
