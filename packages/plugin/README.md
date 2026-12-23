# Tomradery

The Tomradery software factory, inside Tomrade. So far it:

- counts the project's open issues, as an agent tool and in the status bar
- lists what waits on a person in the sidebar, longest wait first, with the count and the longest wait in the status bar. A ticket waits when it is Verifying, or is open and labelled `needs-person`. Rows link to their tickets, but Tomrade 0.34 does not follow such links yet.

## Develop

Run these in `packages/plugin`, after `pnpm install` at the repository root:

```sh
pnpm run dev     # rebuilds on every change; load this folder in Tomrade → Settings → Plugins → Load folder
pnpm run test    # runs src/test.ts against a throwaway project, sandboxed
pnpm run check   # what someone installing it will see
pnpm run pack    # a .tomrade-plugin file anyone can install
```
