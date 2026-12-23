# Tomradery

A software factory that lives inside Tomrade: the backlog is the factory floor, agents and people work it together, and a person makes the decisions at the end of the line. It ships as one Tomrade plugin.

## Stack

Settled in [decision 0001](docs/decisions/0001-tomradery-stack-typescript-plugin-workspace-on-tomrade-s-sdk.md). Read it before changing any of this.

- **Language:** TypeScript, ESM, Node 26. A Tomrade plugin has to be JavaScript.
- **Package manager:** pnpm 11 workspace. The exact version is pinned in `package.json`.
- **Framework:** `@tomradex/plugin-sdk` and `@tomradex/plugin-cli` in SDK mode, never full mode, which breaks on Tomrade's minor releases. If the SDK can't do something, that is an upstream Tomrade ticket.
- **Validation:** zod 4.
- **UI and routing:** plain TypeScript drawing SVG. No UI framework, no router.
- **State:** Tomrade's backlog is the source of truth. The plugin keeps only derived state and its own tables through `ctx.db`.
- **Tests:** vitest for `packages/core`, `packages/decider`, `tools/reviewer` and `tools/sampler`; `tomrade-plugin test` runs the plugin in a sandbox.
- **Lint:** `tsc` and ESLint with typescript-eslint.
- **CI:** GitHub Actions runs `pnpm verify`, then the `tools/reviewer` tests, on every pull request and push to main, read-only and without secrets.
- **Deployment:** a `.tomrade-plugin` package loaded from a folder or file. No server.
- **License:** Apache-2.0.

## Commands

Run from the repository root, after `pnpm install`.

| Command | What it does |
|---|---|
| `pnpm verify` | Everything below, in order. Run it before pushing. It leaves out the `tools/reviewer` tests; CI runs both |
| `pnpm build` | Bundles the plugin into `packages/plugin/dist/` |
| `pnpm typecheck` | `tsc` in every package |
| `pnpm lint` | ESLint |
| `pnpm test` | vitest, then the plugin scenario in `packages/plugin/src/test.ts`. Leaves out `tools/reviewer` |
| `pnpm -C tools/reviewer test` | The `tools/reviewer` tests. Run them yourself when you change `tools/reviewer`; `pnpm verify` does not |
| `pnpm check` | What Tomrade reports to someone installing the plugin |
| `pnpm grade` | A person grades the public examples in the terminal; `--second` for a second grader. An AI never runs it to grade |
| `pnpm score --models <a,b>` | Measures one or two deciders against the grades and writes a report to `examples/scores/`. Calls the models, so it is not part of `verify` |
| `pnpm sample --role <builder\|writer\|on-duty>` | Draws a random sample of a role's past work in this project from Claude Code's saved sessions, one outline each, into the git-ignored `.samples/`. `--days 14 --count 50` are the defaults, `--seed` repeats a draw, `--full <id>` writes one session in full. Calls no model |
| `pnpm review` | Ergo's review of the current change against `main`; `--base <ref>` picks another base. Calls a model, so it is not part of `verify` |

To try it in Tomrade, run `pnpm run dev` in `packages/plugin` and load that folder under Settings → Plugins → Load folder.

The build rewrites `inject`, `optional` and `contributes` in `packages/plugin/tomrade-plugin.json`. Commit those changes.

## Layout

- `packages/core`: pure types and logic. The plugin bundles it from source, so it has no build step.
- `packages/plugin`: the one Tomrade plugin, id `plnhrbr/tomradery`. Every id it registers starts with `tomradery`.
- `packages/decider`: the one-byte decider library. Holds the published code lists in `codes/` and their validator, `decide()`, the `tomradery-decide` command and the tools behind `pnpm grade` and `pnpm score`.
- `examples`: the public example set and the grades people gave it. Links only, never copied text.
- `tools/reviewer`: the Ergo review behind `pnpm review`, ported from Kubetorio.
- `tools/sampler`: the draw behind `pnpm sample`.
- `docs/decisions`: copies of the decisions recorded in Tomrade.

## House rules

- Keep the diff to the ticket.
- Run `pnpm review` before opening a pull request, fix or answer every finding, and paste the result in the pull request.
- `packages/core` stays free of I/O and never imports from Tomrade. ESLint refuses `node:*` and `@tomradex/*` imports there.
- No customer data, ticket titles or people's names in anything that leaves Tomrade.
- Say when AI wrote something.
- Branches are `<key>/<slug>` in lowercase (`rad-42/short-slug`). Commit messages and pull request titles name the key (`RAD-42: …`).

<!-- BEGIN TOMRADE -->
## Tomrade

The backlog for this repository lives in Tomrade (project "Tomradery"), reachable as the `tomrade` MCP server (`.mcp.json` for Claude Code and WorkBuddy, `.pi/extensions/tomrade.ts` for Pi, `opencode.json` for OpenCode).
This section applies only when Tomrade answers in your session: through the `tomrade` MCP server or, when that server is missing or its tools fail to connect, through the `tomrade` command in a shell, which calls the same tools (`tomrade claim RAD-42`, `tomrade note "<one line>"`, `tomrade link --pr <url> --scope-checked`, `tomrade create "<title>"`, `tomrade list --search <words>`, `tomrade show RAD-42`; `tomrade --help` lists them). Tomrade runs on one developer's machine; when neither answers (no such server or command, or the command says Tomrade is not running) everything below is void: work as usual, never try to reach Tomrade another way, and never mention tickets you cannot read.
Claude Code reports session lifecycle through repository hooks, Pi through that extension and OpenCode through `.opencode/plugins/tomrade.js`. The hooks also carry Tomrade's answer: a code change made before this session claimed a ticket, or recorded the person's word to go without one, is refused with the way on. Pi loads the extension once you trust the project.
Use `note_progress` only when the claim's result says `tracking.tracked` is true.
For other MCP-capable agents, add a Streamable HTTP server named `tomrade` with URL http://127.0.0.1:19090/mcp/0bb2a5b8-b44f-4df6-b612-78f602e7b2ad in that agent's own settings. No configuration is generated for other tools; reading AGENTS.md alone supplies instructions, not MCP tools or session tracking.
Not every session works on a ticket, and not every ticket involves code: never invent one. Work without a ticket is fine.
When the `tomrade` MCP server is available, call its tool `get_project_rules` before your first reply in every session and follow what it returns throughout: the person keeps rules there for every agent in this project.

### Before changing this repository

Before changing code here, look where you are: the checkout's branch, and whether this session holds a ticket. A session that holds a ticket goes on with it turn after turn; when the checkout is already on a ticket's branch (its name carries a key) and the request continues that work, `claim_ticket` that key once and go on there — no new ticket or branch per request. A new piece of work the person asked for gets a ticket of its own — `create_item` (or the key they named), then `claim_ticket` — and is made on the branch the claim returns, every commit message naming the key; do not ask first for that: the person can change or drop the ticket, and the sidebar shows what this session works on from the moment it claims. When it is unclear a ticket is wanted (a tiny fix, an experiment, something they may want kept out of the backlog), ask them first; if they want it done here without one, call `work_without_ticket` with their words and go on. Never edit or commit on the default branch, or on another ticket's branch, without one of these. Reading, searching, explaining and answering questions need nothing.

### When the work is a ticket (the user or the branch names a key such as `RAD-42`) and the `tomrade` server is available

- Call `claim_ticket("RAD-42")` before starting: it returns the ticket and the branch to use, and marks it Doing. A session that claimed a ticket owns only that ticket.
- Implement only its stated outcome and acceptance criteria; neighboring tickets are context, not extra work. Work you find for another ticket stays untouched — mention it when you sync.
- Branch names follow `{key}/{slug}` (for example `rad-42/short-slug`); every commit message names the key (`RAD-42: …`).
- Before pushing, inspect the complete diff against the default branch and remove models, screens, flows, APIs, refactors, and cleanup that the ticket does not require. Then call `link_code` with the pull request URL and `scopeChecked: true`. Never mark a ticket done yourself — merging does that.
- When `claim_ticket` returns `tracking.tracked: true`, call `note_progress` with one line at milestones; otherwise follow its connection instructions first.

### Syncing back

When the user asks to sync with Tomrade (in Claude Code: `/tomrade:sync`; in Codex: `$tomrade-sync`) and the `tomrade` server is available:

1. Gather what this session did: what was built, changed, decided or found — from the conversation and, in a git repository, from the current branch, its commits not on the default branch, and any pull request.
2. Match the work to tickets. A key in the branch, a commit, the pull request or the conversation settles it (get_item). Without one, search list_items with one or two distinctive words and take only a ticket that clearly describes this work. Work that matches no ticket stays unmatched, and that is fine.
3. Before writing, show the user a short list: what you will change on each ticket, and any follow-up tickets you would file. When every match came from a key and nothing new would be filed, go ahead; otherwise wait for the user to confirm or adjust.
4. Write:
   - Code: link_code with the branch, and the pull request URL if there is one. From then on Tomrade reads the status from git (commits → Doing, open pull request → Verifying, merge → Done); never mark a code ticket done yourself.
   - Work without code: change_status to doing once it has started, or submit_delivery with a short report when it is finished and needs the user's review. Mark it done only when the user says so: once a delivery is submitted, that is review_delivery with their words in userSaid, never change_status.
   - Progress: note_progress with one line, when Tomrade tracks this session; if it answers that it does not, skip it.
   - Follow-ups: create_item, one per separate piece of work this session found but did not do. Do not file a ticket for finished work unless the user asks for one.
5. End with a short summary: each ticket and what changed on it, the keys of new tickets, and the work you left unmatched.

When a meaningful piece of work looks like it belongs to a ticket, you may offer once to sync it back; drop it if the user declines.
<!-- END TOMRADE -->
