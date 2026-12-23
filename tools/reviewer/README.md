# Reviewer

`pnpm review [--base <ref>]` sends the current change to Ergo (Amazon Bedrock) through Pi and prints one review to stdout. It never edits, stages or posts. Diagnostics and the estimated cost go to stderr.

The diff is the commits since the merge base with `--base` (default `main`), then staged, then unstaged changes. Untracked files are left out; `git add -N <path>` includes them.

## Needs

- `pi` on `PATH`, or `PI_CLI=/path/to/pi/dist/cli.js`. Tested with Pi 1.10.0.
- Bedrock access to `us.amazon.ergo-1.0`: `/login amazon-bedrock` in Pi, or AWS credentials in the environment.

## Limits

- Diffs are split at file boundaries into chunks of 256 KiB, four at most, one model call each. Anything left out is named under `Not checked`.
- Exit code 0 means a review was printed, with or without findings. If a later chunk fails, the finished chunks are still printed and `Not checked` says so. Any other failure exits 1 with the reason on stderr.
- Pi gets read and search tools only, but runs with your permissions. Review only code you trust.
- `KEEP_REVIEW_TEMP=1` keeps the temporary files, including a copy of Pi's credentials. Delete them afterwards.

The repository name, temp prefix and default base are at the top of `review-config.mjs`. Where the prompt and scripts come from is in `PONYTAIL-PROVENANCE.md`.
