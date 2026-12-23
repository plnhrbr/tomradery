import { expect, test } from "vitest";
import { countOpen } from "./index";

test("countOpen leaves out done and cancelled tickets", () => {
  const tickets = ["backlog", "todo", "doing", "verifying", "done", "cancelled"].map((status) => ({ status }));
  expect(countOpen(tickets)).toBe(4);
});
