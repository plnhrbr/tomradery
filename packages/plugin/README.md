# Tomradery

The Tomradery software factory, inside Tomrade. So far this is only the starting point: it counts the project's open issues, as an agent tool and in the status bar.

## Develop

Run these in `packages/plugin`, after `pnpm install` at the repository root:

```sh
pnpm run dev     # rebuilds on every change; load this folder in Tomrade → Settings → Plugins → Load folder
pnpm run test    # runs src/test.ts against a throwaway project, sandboxed
pnpm run check   # what someone installing it will see
pnpm run pack    # a .tomrade-plugin file anyone can install
```
