import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { draw, findOutcome, inFull, mask, outline, type Piece, privateFolder, readPieces, reviewFindings } from "./sample.ts";

// Every session here is invented.
const tmp = mkdtempSync(join(tmpdir(), "sampler-"));
afterAll(() => rmSync(tmp, { recursive: true }));

const at = (minute: number) => `2026-01-10T10:${String(minute).padStart(2, "0")}:00.000Z`;
const user = (minute: number, content: unknown, more = {}) => ({ type: "user", timestamp: at(minute), message: { content }, ...more });
const agent = (minute: number, ...content: unknown[]) => ({ type: "assistant", timestamp: at(minute), message: { content } });
const talk = (project: string, key: string, text: string) =>
  `Current Tomrade state (supersedes earlier snapshots):\n\nThis conversation belongs to the project "${project}" (its keys look like ${key}-1).\n\nUSER MESSAGE:\n\n${text}`;

let saved = 0;
/** Saves an invented session and reads this project's pieces back. */
function read(rows: object[], folder = "-worktrees-tomradery-1") {
  const sessions = join(tmp, String(++saved));
  mkdirSync(join(sessions, folder), { recursive: true });
  writeFileSync(join(sessions, folder, "s1.jsonl"), `${rows.map((r) => JSON.stringify(r)).join("\n")}\n{"type":"user","unfin`);
  return readPieces(sessions, new Date("2026-01-01"));
}
const found = (rows: object[], folder?: string) => read(rows, folder).map((p) => `${p.role} ${p.ticket ?? p.id}`);

describe("which sessions count", () => {
  it("finds the ticket in the opening message or the branch, in any folder", () => {
    expect(found([user(0, 'Implement RAD-7 — "Paint"')], "-worktrees-kubetorio-1")).toEqual(["builder RAD-7"]);
    expect(found([user(0, talk("Tomradery", "RAD", 'Implement RAD-7 — "Paint"'))])).toEqual(["builder RAD-7"]);
    expect(found([user(0, "please go on", { gitBranch: "rad-8/roof" })])).toEqual(["builder RAD-8"]);
    expect(found([user(0, "Work on RAD-9: Write the guide.", { gitBranch: "HEAD" })])).toEqual(["writer RAD-9"]);
    expect(found([user(0, "Work on RAD-9: Write the guide.", { gitBranch: "rad-9/guide" })])).toEqual(["writer RAD-9"]);
    expect(found([user(0, "Work on RAD-9", { gitBranch: "rad-9/roof" })])).toEqual(["builder RAD-9"]);
  });

  it("leaves out another project's session, also in this project's folder and when it mentions this one", () => {
    const quote = user(1, [{ type: "tool_result", tool_use_id: "a", content: talk("Tomradery", "RAD", "Implement RAD-7") }]);
    expect(found([user(0, 'Implement KUB-7 — "Rails"'), quote])).toEqual([]);
    expect(found([user(0, "Work on KUB-7: like RAD-7 in Tomradery"), quote])).toEqual([]);
    expect(found([user(0, "compare this with RAD-7", { gitBranch: "kub-7/rails" }), quote])).toEqual([]);
    expect(found([user(0, talk("Kubetorio", "KUB", "how is Tomradery's RAD-7 doing?")), quote])).toEqual([]);
    expect(found([user(0, "what is Tomradery?"), quote])).toEqual([]);
  });

  it("cuts the main conversation at each message from the person", () => {
    const pieces = read([
      user(0, talk("Tomradery", "RAD", "file two tickets")),
      agent(1, { type: "text", text: "Filed." }),
      user(2, "<task-notification>done</task-notification>", { origin: { kind: "task-notification" } }),
      user(3, "[Request interrupted by user]"),
      user(4, talk("Tomradery", "RAD", "start the first"))
    ]);
    expect(pieces.map((p) => [p.role, p.id, p.start, p.end])).toEqual([
      ["on-duty", "s1.1", at(0), at(3)],
      ["on-duty", "s1.2", at(4), at(4)]
    ]);
  });

  it("goes by when the work ended", () => {
    const sessions = join(tmp, String(saved));
    expect(readPieces(sessions, new Date(at(4)))).toHaveLength(1);
    expect(readPieces(sessions, new Date(at(5)))).toHaveLength(0);
  });
});

describe("draw", () => {
  const pieces = Array.from({ length: 30 }, (_, i) => ({ id: `s${i}`, role: "builder", start: "", end: "", rows: [] }) as Piece);
  const ids = (drawn: Piece[]) => drawn.map((p) => p.id);

  it("repeats with the same seed, whatever order the sessions come in", () => {
    expect(ids(draw(pieces, "a", 10))).toEqual(ids(draw([...pieces].reverse(), "a", 10)));
    expect(ids(draw(pieces, "a", 10))).not.toEqual(ids(draw(pieces, "b", 10)));
  });

  it("takes all of them when there are fewer", () => {
    expect(ids(draw(pieces, "a", 50)).sort()).toEqual(ids(pieces).sort());
  });
});

const TOKEN = `ghp_${"a1B2".repeat(9)}`;
const session = () =>
  read([
    user(0, 'Implement RAD-7 — "Paint"'),
    agent(1, { type: "text", text: "I will run the tests." }, { type: "tool_use", id: "c1", name: "Bash", input: { command: `T=${TOKEN} pnpm test` } }),
    user(2, [{ type: "tool_result", tool_use_id: "c1", is_error: true, content: "Exit code 1\none test failed" }]),
    user(3, "try again"),
    agent(4, { type: "tool_use", id: "c2", name: "Read", input: { file_path: "paint.ts", api_key: "short", secretKey: "hunter2", password: 1234, tokens: ["hunter3"] } }),
    user(5, [{ type: "tool_result", tool_use_id: "c2", content: [{ type: "text", text: "export const paint = 1;" }] }, { type: "text", text: "and stop" }]),
    { type: "pr-link", timestamp: at(6), prUrl: "https://github.com/o/r/pull/3" }
  ])[0]!;

const pull = (more = {}) =>
  JSON.stringify({ state: "MERGED", body: "", headRefName: "rad-7/paint", isCrossRepository: false, createdAt: at(10), closedAt: at(20), reviews: [], ...more });

const REVIEW = "What this change does: paints.\n\n### Must fix\n1. **Drips**\n\n### Should fix\n2. **Colour**\n3. **Brush**\n\nVerdict: fix 1 first.";

describe("outcome", () => {
  it("reports what GitHub and Tomrade say", async () => {
    const outcome = await findOutcome(session(), async (command, args) => {
      if (command === "tomrade") return JSON.stringify({ evidence: { reviews: [{ decision: "changes-requested" }, { decision: "accepted" }] } });
      if (args[0] === "pr") return pull({ body: `Mine.\n\n${REVIEW}` });
      return JSON.stringify([
        { status: "completed", conclusion: "failure", createdAt: at(11) },
        { status: "completed", conclusion: "success", createdAt: at(12) },
        { status: "in_progress", conclusion: "", createdAt: at(13) },
        { status: "completed", conclusion: "failure", createdAt: at(30) }
      ]);
    });
    expect(outcome).toEqual({
      pullRequest: "https://github.com/o/r/pull/3 (merged)",
      checks: "1 of 2 runs failed",
      findings: "1 must fix, 2 should fix",
      verdict: "sent back, then accepted, then merged"
    });
  });

  it("says which of several pull requests it means, and nothing about a fork's checks", async () => {
    const piece = session();
    piece.rows.push({ type: "pr-link", prUrl: "https://github.com/o/r/pull/4" });
    const outcome = await findOutcome(piece, async (command, args) => {
      if (command === "tomrade") throw new Error("not running");
      if (args[0] === "run") return JSON.stringify([{ status: "completed", conclusion: "failure", createdAt: at(11) }]);
      return args[2]?.endsWith("3") ? pull({ state: "CLOSED", reviews: [{ state: "CHANGES_REQUESTED" }] }) : pull({ isCrossRepository: true });
    });
    expect(outcome.verdict).toBe("sent back on GitHub (#3), then merged (#4)");
    expect(outcome.checks).toBe("1 of 1 runs failed (#3)");
  });

  it("says Unknown when nobody answers", async () => {
    const piece = { ...session(), rows: [] };
    const text = outline(piece, await findOutcome(piece, () => Promise.reject(new Error("not installed"))));
    expect(text.match(/: Unknown$/gm)).toHaveLength(4);
  });

  it("tells a clean review from none", () => {
    expect(reviewFindings("What this change does: paints.\n\nLooks good. Ship.\nChecked paint.ts")).toBe("none");
    expect(reviewFindings("I looked at it myself.\n\n1. Fine")).toBeUndefined();
  });
});

describe("what gets written", () => {
  it("outlines the request, the calls and the failures", () => {
    const text = outline(session(), {});
    expect(text).toContain('## Asked\n\nImplement RAD-7 — "Paint"');
    expect(text).toContain("- **Said:** I will run the tests.\n- Bash: T=[masked] pnpm test\n- **Person:** try again\n- Read: paint.ts");
    expect(text).toContain("## Failed\n\n- Bash: T=[masked] pnpm test\n  - Exit code 1 one test failed");
    expect(text).not.toContain("export const paint");
  });

  it("writes a session in full, with keys masked", () => {
    const text = inFull(session());
    expect(text).toContain("export const paint = 1;");
    expect(text).toContain("## Person\n\nand stop");
    expect(text).toContain("api_key: [masked]\nsecretKey: [masked]\npassword: [masked]\ntokens: [masked]");
    expect(text).not.toContain(TOKEN.slice(0, 12));
  });

  it.each([
    [`Authorization: Bearer ${"x1".repeat(10)}`, "Authorization: Bearer [masked]"],
    ["Authorization: Bearer abcdefghijklmnop", "Authorization: Bearer [masked]"],
    ["Authorization: Basic abcdefghijklmnop", "Authorization: Basic [masked]"],
    ["-----BEGIN PGP PRIVATE KEY BLOCK-----\nabc\n-----END PGP PRIVATE KEY BLOCK-----", "[masked]"],
    ["AWS_SECRET_ACCESS_KEY=abc/def+123", "AWS_SECRET_ACCESS_KEY=[masked]"],
    [String.raw`{\"password\": \"two words\"}`, String.raw`{\"password\": \"[masked]\"}`],
    ["curl --token abcdef123", "curl --token [masked]"],
    ["postgres://me:hunter2@db/x", "postgres://me:[masked]@db/x"],
    [`sk-ant-${"a".repeat(20)}`, "[masked]"],
    ["-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----", "[masked]"],
    ["commit 0123456789abcdef0123456789abcdef01234567 for RAD-7", "commit 0123456789abcdef0123456789abcdef01234567 for RAD-7"],
    ["Basic understanding of 26,000 tokens", "Basic understanding of 26,000 tokens"]
  ])("masks %s", (text, masked) => expect(mask(text)).toBe(masked));

  it("writes only where git ignores it", () => {
    const repo = join(tmp, "repo");
    mkdirSync(repo);
    spawnSync("git", ["init", "--quiet"], { cwd: repo });
    writeFileSync(join(repo, ".gitignore"), ".samples/\n");
    expect(() => privateFolder(join(repo, "open"), repo)).toThrow("Nothing written");
    expect(existsSync(join(repo, "open"))).toBe(false);
    expect(readFileSync(privateFolder(join(repo, ".samples/a"), repo)("x.md", "hi"), "utf8")).toBe("hi");
    mkdirSync(join(repo, "docs"));
    symlinkSync(join(repo, "docs"), join(repo, ".samples/link"));
    expect(() => privateFolder(join(repo, ".samples/link"), repo)).toThrow("Nothing written");
  });
});
