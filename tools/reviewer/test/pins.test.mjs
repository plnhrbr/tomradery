import { test } from "vitest";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));

test("Ponytail prompt matches the pinned v5.4.0 content", () => {
  const prompt = readFileSync(join(root, "ponytail-review-5.4.0.md"));
  const digest = createHash("sha256").update(prompt).digest("hex");
  assert.equal(digest, "d8cd6b9566e0c92907a6fd9a503860a4e332548f4a2c078aba63ab213d5a89da");
});
