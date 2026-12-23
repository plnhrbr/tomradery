/**
 * `pnpm sample`: draws a random sample of a role's past work from Claude Code's saved sessions on this machine.
 *
 *   pnpm sample --role builder --days 14 --count 50 [--seed <seed>]   one outline per piece
 *   pnpm sample --full <id>                                           one session, or one piece, in full
 *
 * It calls no model. It asks `gh` and `tomrade` how things turned out; what they can't answer is "Unknown".
 *
 * One piece of work is:
 * - builder: a session on one of this project's coding tickets
 * - writer: a session on one of its other tickets, which Tomrade opens with "Work on RAD-1:". A session doesn't say whether its ticket is a document
 * - on-duty: one message from the person in the project's main conversation, and everything up to the next one
 */
import { execFile, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { globSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";

const PROJECT = "Tomradery";
const PREFIX = "RAD";
const ROLES = ["builder", "writer", "on-duty"] as const;
export type Role = (typeof ROLES)[number];

const MASK = "[masked]";
const SECRET_NAME = "(?:api[_-]?key|access[_-]?key|private[_-]?key|token|secret|passw(?:or)?d|credential|authorization|cookie)";
const secretName = new RegExp(`${SECRET_NAME}\\w*$`, "i");
const SECRETS: [RegExp, string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY[A-Z ]*-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY[A-Z ]*-----|$)/g, MASK],
  [/\b(?:sk|pk|rk)[-_][\w-]{16,}/g, MASK],
  [/\b(?:gh[a-z]_|github_pat_|glpat-|npm_|hf_|xox[a-z]-|xapp-)[\w-]{10,}/g, MASK],
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, MASK],
  [/\bAIza[\w-]{30,}/g, MASK],
  [/\beyJ[\w-]{8,}\.[\w-]{8,}(?:\.[\w-]*)?/g, MASK],
  [/(authorization(?:\\?["'])?\s*[:=]\s*\\?["']?(?:[a-z]+\s+)?)[^\s"'\\]+/gi, `$1${MASK}`],
  [/\b(Bearer)\s+[\w.~+/=-]{6,}/gi, `$1 ${MASK}`],
  [/\b(Basic)\s+(?=\S*[\d+/=])[\w.~+/=-]{8,}/gi, `$1 ${MASK}`],
  [/(\b[a-z][a-z\d+.-]{0,30}:\/\/[^\s:/@]*:)[^\s/@]+@/gi, `$1${MASK}@`],
  // NAME="value" (also inside escaped JSON), NAME=value and --name value.
  [new RegExp(`(${SECRET_NAME}\\w*(?:\\\\?["'])?\\s*[:=]\\s*\\\\?["'])(?!Bearer |Basic |\\[masked)[^"'\\\\\\n]+`, "gi"), `$1${MASK}`],
  [new RegExp(`(${SECRET_NAME}\\w*(?:\\\\?["'])?\\s*[:=]\\s*)(?!Bearer |Basic |\\[masked)[^\\s"'\\\\]{4,}`, "gi"), `$1${MASK}`],
  [new RegExp(`(--[\\w-]{0,40}${SECRET_NAME}\\s+["']?)(?!\\[masked)[^\\s"']{6,}`, "gi"), `$1${MASK}`]
];

export const mask = (text: string) => SECRETS.reduce((t, [pattern, to]) => t.replace(pattern, to), text);

/** Masks every string on the way in, so nothing later can print, or cut in half, a key it never saw. */
const parseMasked = (json: string): unknown =>
  JSON.parse(json, (name, value: unknown) => (secretName.test(name) ? MASK : typeof value === "string" ? mask(value) : value));

interface Block {
  type: string;
  text?: string;
  thinking?: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
  tool_use_id?: string;
  is_error?: boolean;
  content?: string | Block[];
}

interface Row {
  type?: string;
  timestamp?: string;
  gitBranch?: string;
  isMeta?: boolean;
  isSidechain?: boolean;
  isCompactSummary?: boolean;
  origin?: { kind?: string };
  message?: { content?: string | Block[] };
  prUrl?: string;
}

export interface Piece {
  /** The session's id, with the number of the stretch behind a dot for on-duty. */
  id: string;
  role: Role;
  ticket?: string;
  start: string;
  end: string;
  rows: Row[];
}

const blocks = (row: Row): Block[] => {
  const content = row.message?.content ?? [];
  return typeof content === "string" ? [{ type: "text", text: content }] : content;
};

const textOf = (content: Block["content"]) =>
  typeof content === "string" ? content : (content ?? []).map((b) => b.text ?? `[${b.type}]`).join("\n");

/** What a person, or Tomrade for them, wrote in this row. Undefined for tool results, notifications and other machinery. */
function prompt(row: Row): string | undefined {
  if (row.type !== "user" || row.isMeta || row.isCompactSummary) return undefined;
  if (row.origin?.kind && row.origin.kind !== "human") return undefined;
  const text = blocks(row).filter((b) => b.type === "text").map((b) => b.text ?? "").join("\n").trim();
  return !text || /^(?:<task-notification>|\[Request interrupted)/.test(text) ? undefined : text;
}

/** Tomrade puts the project's state in front of a message in a project's conversation. */
const projectOf = (text: string) => /^Current Tomrade state[^\n]*\s+This conversation belongs to the project "([^"\n]+)"/.exec(text)?.[1];

const asked = (text: string) => {
  const marker = "\nUSER MESSAGE:\n";
  return projectOf(text) && text.includes(marker) ? text.slice(text.indexOf(marker) + marker.length).trim() : text;
};

/**
 * The pieces of this project's work in one session; none when it is another project's. The folder never counts, because
 * projects share worktree folders. What counts, in this order: the ticket the opening message starts on, the project
 * whose conversation it is, the ticket the branch names. Tool results never count: any session can quote another.
 */
export function piecesOf(session: string, all: Row[]): Piece[] {
  const rows = all.filter((r) => !r.isSidechain);
  const piece = (id: string, role: Role, part: Row[], ticket?: string): Piece[] => {
    const times = part.flatMap((r) => r.timestamp ?? []).sort();
    return times.length ? [{ id, role, ticket, start: times[0]!, end: times.at(-1)!, rows: part }] : [];
  };

  const starts = rows.flatMap((row, at) => {
    const text = prompt(row);
    return text ? [{ at, text }] : [];
  });
  const opening = starts[0]?.text ?? "";
  const named = /^(?:(Implement|Bootstrap)|Continue|(Work on)|<review-comments ticket=)\W*([A-Z]+-\d+)\b(:?)/.exec(asked(opening));
  const branch = rows.flatMap((r) => /^([a-z]+-\d+)\//i.exec(r.gitBranch ?? "")?.[1]?.toUpperCase() ?? [])[0];

  if (!named && projectOf(opening)) {
    let project: string | undefined;
    return starts.flatMap(({ at, text }, i) => {
      project = projectOf(text) ?? project;
      return project === PROJECT ? piece(`${session}.${i + 1}`, "on-duty", rows.slice(at, starts[i + 1]?.at)) : [];
    });
  }
  const ticket = named?.[3] ?? branch;
  if (!ticket?.startsWith(`${PREFIX}-`)) return [];
  const general = named?.[2] && named[4];
  return piece(session, !general && (branch || named?.[1]) ? "builder" : "writer", rows, ticket);
}

/** This project's pieces in the saved sessions that ended after `since`. */
export function readPieces(sessions: string, since: Date, name = "*"): Piece[] {
  return globSync(`*/${name}.jsonl`, { cwd: sessions }).flatMap((file) => {
    const path = join(sessions, file);
    if (statSync(path).mtime < since) return [];
    const text = readFileSync(path, "utf8");
    // Most sessions are other projects'. Skip them before the slow part.
    if (!text.includes(`${PREFIX}-`) && !text.includes(`"${PREFIX.toLowerCase()}-`) && !text.includes(PROJECT)) return [];
    const rows = text.split("\n").flatMap((line) => {
      try {
        return [parseMasked(line) as Row];
      } catch {
        return []; // An empty line, or the unfinished last line of a session that is still running.
      }
    });
    return piecesOf(basename(file, ".jsonl"), rows).filter((p) => new Date(p.end) >= since);
  });
}

/** Orders by a hash of seed and id, so the order the disk lists files in doesn't matter. */
export function draw(pieces: Piece[], seed: string, count: number): Piece[] {
  const rank = (p: Piece) => createHash("sha256").update(`${seed} ${p.id}`).digest("hex");
  return pieces
    .map((p) => ({ p, rank: rank(p) }))
    .sort((a, b) => (a.rank < b.rank ? -1 : 1))
    .slice(0, count)
    .map(({ p }) => p);
}

/** Runs a command and gives what it printed. Rejects when it fails. */
export type Run = (command: string, args: string[]) => Promise<string>;

interface Pull {
  state: string;
  body: string;
  headRefName: string;
  isCrossRepository: boolean;
  createdAt: string;
  closedAt: string | null;
  reviews: { state: string }[];
}
const PULL_FIELDS = "state,body,headRefName,isCrossRepository,createdAt,closedAt,reviews";

export interface Outcome {
  pullRequest?: string;
  checks?: string;
  findings?: string;
  verdict?: string;
}

/** The findings of the review printed in a pull request, counted by severity. Undefined when it holds no review. */
export function reviewFindings(body: string): string | undefined {
  const text = body.replace(/\r/g, "");
  const review = /^What this change does:[\s\S]*?^(?:Verdict:|Looks good\. Ship\.)/m.exec(text)?.[0];
  if (!review) return undefined;
  const counts = new Map<string, number>();
  let section: string | undefined;
  for (const line of review.split("\n")) {
    section = /^(?:#{1,6}\s*|\*\*)(Must fix|Should fix|Nice to have)\b/i.exec(line)?.[1]?.toLowerCase() ?? section;
    if (section && /^\d+\.\s+\S/.test(line)) counts.set(section, (counts.get(section) ?? 0) + 1);
  }
  if (counts.size) return [...counts].map(([name, n]) => `${n} ${name}`).join(", ");
  return review.endsWith("Ship.") ? "none" : undefined;
}

/** Only what GitHub and Tomrade say. A field stays empty when neither does. */
export async function findOutcome(piece: Piece, run: Run): Promise<Outcome> {
  const ask = async <T>(command: string, args: string[]) => {
    try {
      return parseMasked(await run(command, args)) as T;
    } catch {
      return undefined;
    }
  };
  const urls = [...new Set(piece.rows.flatMap((r) => (r.type === "pr-link" && r.prUrl) || []))].filter((url) =>
    /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/.test(url)
  );
  const pulls = await Promise.all(
    urls.map(async (url) => {
      const pull = await ask<Pull>("gh", ["pr", "view", url, "--json", PULL_FIELDS]);
      const repository = url.split("/").slice(3, 5).join("/");
      // `gh pr checks` knows only the last commit and would hide a failure that was fixed since. The branch keeps them
      // all, but counts only while this pull request was open. A fork's branch name means nothing in this repository.
      const runs =
        pull &&
        !pull.isCrossRepository &&
        (await ask<{ status: string; conclusion: string; createdAt: string }[]>("gh", [
          ...["run", "list", "--repo", repository, "--branch", pull.headRefName],
          ...["--limit", "100", "--json", "status,conclusion,createdAt"]
        ]));
      const during = (at: string) => pull && at >= pull.createdAt && (!pull.closedAt || at <= pull.closedAt);
      return { url, pull, runs: (runs || []).filter((r) => r.status === "completed" && during(r.createdAt)) };
    })
  );
  const ticket =
    piece.ticket &&
    (await ask<{ evidence?: { reviews?: { decision: string }[] } }>("tomrade", ["show", piece.ticket, "--json"]));

  // With several pull requests, each fact says which one it is about.
  const about = (url: string) => (pulls.length > 1 ? ` (#${url.split("/").at(-1)})` : "");
  const each = (fact: (p: (typeof pulls)[number]) => string | undefined) =>
    pulls
      .flatMap((p) => {
        const said = fact(p);
        return said ? [said + about(p.url)] : [];
      })
      .join("; ") || undefined;
  const words: Record<string, string> = {
    "changes-requested": "sent back",
    CHANGES_REQUESTED: "sent back on GitHub",
    accepted: "accepted",
    APPROVED: "approved on GitHub"
  };
  const verdicts = [
    ...((ticket && ticket.evidence?.reviews) || []).map((r) => words[r.decision]),
    ...pulls.flatMap(({ url, pull }) =>
      [...(pull?.reviews.map((r) => words[r.state]) ?? []), pull?.state === "MERGED" ? "merged" : undefined].map((w) => w && w + about(url))
    )
  ].filter((w) => w !== undefined);

  return {
    pullRequest: pulls.map(({ url, pull }) => `${url} (${pull?.state.toLowerCase() ?? "state unknown"})`).join("; ") || undefined,
    checks: each(({ runs }) => (runs.length ? `${runs.filter((r) => /^(?:failure|timed_out|startup_failure)$/.test(r.conclusion)).length} of ${runs.length} runs failed` : undefined)),
    findings: each(({ pull }) => pull && reviewFindings(pull.body)),
    verdict: verdicts.join(", then ") || undefined
  };
}

/** Cuts the middle out of a long text: an error usually says what broke at its end. */
const clip = (text: string, length: number) =>
  text.length <= length ? text : `${text.slice(0, length / 2)} […] ${text.slice(-length / 2)}`;
const line = (text: string, length: number) => clip(text.replace(/\s+/g, " ").trim(), length);

const describe = (input: Block["input"] = {}) => {
  const main = input.command ?? input.file_path;
  return typeof main === "string" ? main : JSON.stringify(input);
};

const heading = (p: Piece) => `# ${p.ticket ?? "Main conversation"} · ${p.role}\n\n${p.start} to ${p.end}\n\`pnpm sample --full ${p.id}\``;

export function outline(piece: Piece, outcome: Outcome): string {
  const calls = new Map<string, string>();
  const did: string[] = [];
  const failed: string[] = [];
  let ask: string | undefined;
  for (const row of piece.rows) {
    const text = prompt(row);
    if (text && ask === undefined) ask = asked(text);
    else if (text) did.push(`- **Person:** ${line(asked(text), 400)}`);
    for (const b of blocks(row)) {
      if (row.type === "assistant" && b.type === "text" && b.text?.trim()) did.push(`- **Said:** ${line(b.text, 400)}`);
      if (b.type === "tool_use") {
        const call = `${b.name}: ${line(describe(b.input), 160)}`;
        calls.set(b.id ?? "", call);
        did.push(`- ${call}`);
      }
      if (b.type === "tool_result" && b.is_error)
        failed.push(`- ${calls.get(b.tool_use_id ?? "") ?? "A call"}\n  - ${line(textOf(b.content), 400)}`);
    }
  }
  return `${heading(piece)}

## Asked

${clip(ask ?? "Unknown", 2000)}

## Said and called

${did.join("\n") || "Nothing."}

## Failed

${failed.join("\n") || "No call reported an error."}

## Outcome

- Pull request: ${outcome.pullRequest ?? "Unknown"}
- Failed checks: ${outcome.checks ?? "Unknown"}
- Review findings: ${outcome.findings ?? "Unknown"}
- Sent back or accepted: ${outcome.verdict ?? "Unknown"}
`;
}

export function inFull(piece: Piece): string {
  const parts = piece.rows.flatMap((row) => {
    const text = prompt(row);
    const person = text ? [`## Person\n\n${text}`] : [];
    const rest = blocks(row).flatMap((b) => {
      if (row.type === "assistant" && b.type === "text" && b.text?.trim()) return [`## Said\n\n${b.text}`];
      if (b.type === "thinking" && b.thinking?.trim()) return [`## Thought\n\n${b.thinking}`];
      if (b.type === "tool_use") return [`## Called ${b.name}\n\n${Object.entries(b.input ?? {}).map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`).join("\n")}`];
      if (b.type === "tool_result") return [`## ${b.is_error ? "Failed" : "Result"}\n\n${textOf(b.content)}`];
      return [];
    });
    return [...person, ...rest];
  });
  return `${heading(piece)}\n\n${parts.join("\n\n")}\n`;
}

/** Makes a folder for private text. Refuses one that git would pick up. */
export function privateFolder(folder: string, cwd: string) {
  const check = (path: string) => {
    const { status } = spawnSync("git", ["check-ignore", "--quiet", join(path, "x.md")], { cwd });
    if (status !== 0) throw new Error(`Nothing written: git does not ignore ${path}`);
  };
  check(folder);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  check(realpathSync(folder)); // A link may lead out of the ignored folder.
  return (name: string, text: string) => {
    const file = join(folder, name);
    writeFileSync(file, text, { mode: 0o600 });
    return file;
  };
}

function number(name: string, value: string) {
  if (!/^[1-9]\d{0,4}$/.test(value)) throw new Error(`--${name} needs a whole number from 1 to 99999`);
  return Number(value);
}

async function main() {
  const { values } = parseArgs({
    options: {
      role: { type: "string" },
      days: { type: "string", default: "14" },
      count: { type: "string", default: "50" },
      seed: { type: "string", default: randomBytes(4).toString("hex") },
      full: { type: "string" }
    }
  });
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const samples = join(root, ".samples");
  const sessions = join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"), "projects");

  if (values.full !== undefined) {
    const session = /^([\da-f-]{36})(?:\.\d+)?$/.exec(values.full)?.[1];
    if (!session) throw new Error("--full needs an id from an outline");
    const found = readPieces(sessions, new Date(0), session).filter((p) => p.id === values.full || session === values.full);
    if (!found.length) throw new Error(`No saved ${PROJECT} session has the id ${values.full}`);
    console.log(privateFolder(join(samples, "full"), root)(`${values.full}.md`, found.map(inFull).join("\n")));
    return;
  }

  const role = ROLES.find((r) => r === values.role);
  if (!role) throw new Error(`--role needs one of: ${ROLES.join(", ")}`);
  const { seed } = values;
  if (!/^[\w-]{1,64}$/.test(seed)) throw new Error("--seed takes letters, digits, - and _ only");
  const days = number("days", values.days);
  const now = new Date();
  const pieces = readPieces(sessions, new Date(now.getTime() - days * 86_400_000)).filter((p) => p.role === role);
  const drawn = draw(pieces, seed, number("count", values.count));
  const summary = `Seed ${seed}: ${drawn.length} of ${pieces.length} ${role} pieces from the last ${days} days`;
  if (!drawn.length) return console.log(summary);

  const problems = new Set<string>();
  const run: Run = async (command, args) => {
    try {
      return (await promisify(execFile)(command, args, { cwd: root, timeout: 20_000, maxBuffer: 1 << 26 })).stdout;
    } catch (error) {
      problems.add(command);
      throw error;
    }
  };
  const folder = join(samples, `${now.toISOString().slice(0, 19).replace(/:/g, "")}-${role}-${seed}`);
  const write = privateFolder(folder, root);
  const index: string[] = [];
  // Eight at a time: each piece starts up to a few `gh` and `tomrade` processes.
  for (let at = 0; at < drawn.length; at += 8)
    index.push(
      ...(await Promise.all(
        drawn.slice(at, at + 8).map(async (piece, i) => {
          const name = `${String(at + i + 1).padStart(2, "0")}-${piece.ticket ?? piece.id}.md`;
          write(name, outline(piece, await findOutcome(piece, run)));
          return `- [${name}](${name}): ${piece.id}, ended ${piece.end}`;
        })
      ))
    );
  write("index.md", `# ${summary}\n\nDrawn ${now.toISOString()}\n\n${index.join("\n")}\n`);
  console.log(`${summary}\n${folder}`);
  if (problems.size) console.error(`Some outcomes are Unknown because these commands failed: ${[...problems].join(", ")}`);
}

if (import.meta.main)
  main().catch((error: Error) => {
    console.error(error.message);
    process.exit(1);
  });
