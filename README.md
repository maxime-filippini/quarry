# Quarry

Market data ingestion, portfolio snapshots, and financial analytics pipeline.

## Project structure

```text
packages/
  domain/       Pure domain schemas & logic
apps/
  quarry/       Data ingestion, processing & computation service
  web/          Web UI
infra/
  quarry/       Cloudflare infrastructure stack
```

## Commands

### Workspace

```bash
vp install                      # install dependencies
vp check                        # format, lint (incl. import/no-cycle) & type check
vp check --fix                  # auto-fix formatting & lint issues
vp check packages/domain        # check a single package
vp run -r test                  # run tests across all workspaces
vp run -r build                 # build all workspaces
vp run ready                    # check + test + build
```

### Scripts

```bash
vpx <file.ts>                   # run a TypeScript file directly
```

### Infrastructure (Alchemy)

```bash
vp run infra:state              # list stacks in the Alchemy state store
vp run infra:state -r           # list all state entries recursively
vp run infra:state <path>       # inspect a specific stack/stage path

pnpm --dir infra/quarry exec alchemy dev      # run infra locally
pnpm --dir infra/quarry exec alchemy plan     # preview infrastructure changes
pnpm --dir infra/quarry exec alchemy deploy   # deploy stack
pnpm --dir infra/quarry exec alchemy destroy  # tear down stack
```
