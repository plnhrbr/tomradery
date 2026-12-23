# Provenance

## Prompt

The reviewer uses the `ponytail-review` skill from Ponytail, not the always-on
coding ruleset.

- Upstream: https://github.com/DietrichGebert/ponytail
- Version: `v5.4.0`
- Commit: `4b36f09c2754e7663f93afe1ee8b79b684e59356`
- Source: `skills/ponytail-review/SKILL.md`
- Local file: `ponytail-review-5.4.0.md`
- SHA-256: `d8cd6b9566e0c92907a6fd9a503860a4e332548f4a2c078aba63ab213d5a89da`

The file is vendored so a review never fetches a prompt from a moving branch or
tag. To update it, download the same path at a new full commit, review the diff,
and update this file, `review-config.mjs` and `test/pins.test.mjs`. The upstream
MIT license is in `ponytail-LICENSE.txt`.

## Runner

The scripts, their tests and `review-contract.md` are adapted from Kubetorio's
`.github/advisory-reviewer` at commit `dcbba7ae5bbca116604a8999b26f272fe789e2d71bb16a15979f9bc367a8ad72`
(Apache-2.0). The parts that only its GitHub workflow used were left out.
