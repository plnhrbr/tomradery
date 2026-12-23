/**
 * Prints the public example set, one GitHub issue per line. Run it from the repository root:
 *
 *   GITHUB_TOKEN=$(gh auth token) node packages/decider/src/pick-examples.ts > examples/ticket-sorting.v1.jsonl
 *
 * Every number below is fixed and the draw is a hash, so a second run picks the same issues, except where one
 * was deleted, moved or rewritten since. A published set never changes: write a new version instead.
 */
import { createHash } from "node:crypto";

const PER_REPO = 20;

/** Public repositories, each with the highest issue number the draw may use. Libraries, tools and business apps. */
const REPOS: Record<string, number> = {
  "PostHog/posthog": 150_000,
  "appwrite/appwrite": 17_000,
  "astral-sh/uv": 24_000,
  "calcom/cal.diy": 30_000,
  "chatwoot/chatwoot": 17_000,
  "cli/cli": 15_000,
  "documenso/documenso": 3_700,
  "frappe/erpnext": 72_000,
  "grafana/grafana": 140_000,
  "home-assistant/core": 199_000,
  "immich-app/immich": 34_000,
  "invoiceninja/invoiceninja": 13_000,
  "mastodon/mastodon": 42_000,
  "medusajs/medusa": 18_000,
  "metabase/metabase": 90_000,
  "microsoft/vscode": 350_000,
  "n8n-io/n8n": 48_000,
  "neovim/neovim": 43_000,
  "nextcloud/server": 68_000,
  "pnpm/pnpm": 19_000,
  "saleor/saleor": 20_000,
  "supabase/supabase": 55_000,
  "twentyhq/twenty": 34_000,
  "vitejs/vite": 24_000,
  "withastro/astro": 19_000
};

interface Issue {
  __typename: string;
  number: number;
  title: string;
  body: string;
  author: { __typename: string } | null;
}

const hash = (text: string) => createHash("sha256").update(text).digest("hex");

/** Written by a person, short enough to grade in one sitting, and not in a script the graders may not read. */
const fits = (issue: Issue | null): issue is Issue =>
  issue?.__typename === "Issue" &&
  issue.author?.__typename === "User" &&
  issue.body.trim().length > 0 &&
  issue.body.length <= 4000 &&
  (`${issue.title}${issue.body}`.match(/[^\p{Script=Latin}\P{L}]/gu) ?? []).length <= 20;

async function ask(repo: string, numbers: number[]): Promise<(Issue | null)[]> {
  const [owner, name] = repo.split("/");
  const fields = numbers.map(
    (n) => `n${n}: issueOrPullRequest(number: ${n}) { __typename ... on Issue { number title body author { __typename } } }`
  );
  const response = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { authorization: `Bearer ${process.env.GITHUB_TOKEN}` },
    body: JSON.stringify({ query: `{ repository(owner: "${owner}", name: "${name}") { isPrivate ${fields.join(" ")} } }` })
  });
  if (!response.ok) throw new Error(`GitHub answered ${response.status} for ${repo}`);
  const { data, errors = [] } = (await response.json()) as {
    data?: { repository: ({ isPrivate: boolean } & Record<string, Issue | null>) | null };
    errors?: { type?: string; message: string }[];
  };
  // A number nobody used is expected. Anything else would quietly change the draw.
  const problem = errors.find((e) => e.type !== "NOT_FOUND");
  if (problem || !data?.repository) throw new Error(`${repo}: ${problem?.message ?? "not found"}`);
  if (data.repository.isPrivate) throw new Error(`${repo} is private`);
  const { repository } = data;
  return numbers.map((n) => repository[`n${n}`] ?? null);
}

async function pick([repo, highest]: [string, number]) {
  const picked: { repo: string; number: number; url: string }[] = [];
  const drawn = new Set<number>();
  for (let draw = 0; picked.length < PER_REPO; ) {
    if (drawn.size + 100 > highest) throw new Error(`${repo} has too few issues that fit`);
    const batch: number[] = [];
    while (batch.length < 100) {
      const number = (parseInt(hash(`${repo} ${draw++}`).slice(0, 12), 16) % highest) + 1;
      if (!drawn.has(number)) batch.push(number);
      drawn.add(number);
    }
    for (const issue of (await ask(repo, batch)).filter(fits))
      if (picked.length < PER_REPO)
        picked.push({ repo, number: issue.number, url: `https://github.com/${repo}/issues/${issue.number}` });
  }
  return picked;
}

if (!process.env.GITHUB_TOKEN) throw new Error("Set GITHUB_TOKEN: GitHub's GraphQL API needs one, even for public issues.");
const examples = (await Promise.all(Object.entries(REPOS).map(pick))).flat();
// Mixed by hash, so the first hundred already come from every repository.
examples.sort((a, b) => (hash(a.url) < hash(b.url) ? -1 : 1));
for (const example of examples) console.log(JSON.stringify(example));
