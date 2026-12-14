# quarry-processing

The Python side of Quarry's processing pipeline. It runs as a
[Cloudflare Container](https://developers.cloudflare.com/containers/) behind a
Worker, and builds the derived datasets (returns cleaning, VaR through
[tail-lib](https://github.com/maxime-filippini/tail-lib)) from the raw and
canonical layers in R2.

- The Worker sends small JSON job specs. The container reads and writes R2
  itself, through R2's S3-compatible API.
- FastAPI handlers do the IO. Computation lives in pure functions that take and
  return data.

## Layout

```text
services/processing/
├── Dockerfile            # multi-stage: uv builds a venv, slim runtime copies it
├── pyproject.toml        # deps, ruff and pytest config
├── uv.lock               # committed; the image installs exactly this
├── src/quarry_processing/
│   ├── app.py            # FastAPI app, lifespan dependencies, /health
│   ├── settings.py       # R2_* env vars, parsed by pydantic-settings
│   ├── store.py          # ObjectStore protocol, S3 (boto3) and in-memory impls
│   └── generated/        # (codegen, not hand-written; excluded from ruff)
└── tests/
```

## Run, test, lint

You need [uv](https://docs.astral.sh/uv/). It installs Python 3.14 if missing.

```sh
cd services/processing
uv sync                 # create .venv from uv.lock
uv run pytest           # tests (no network, no R2)
uv run ruff check       # lint
uv run ruff format      # format Python
```

Run the server locally against a real bucket, or any S3-compatible fake:

```sh
export R2_ACCOUNT_ID=... R2_ACCESS_KEY_ID=... R2_SECRET_ACCESS_KEY=... R2_BUCKET=...
# export R2_ENDPOINT_URL=http://localhost:9000   # e.g. MinIO
uv run uvicorn quarry_processing.app:app --port 8080 --reload
curl 'localhost:8080/health?key=raw/some/object.json'
```

`vp check` at the repo root also formats `pyproject.toml` (oxfmt formats TOML).
After `uv add`, run `vp check --fix`, or let the pre-commit hook do it. uv
reads the reformatted file just the same.

## Environment variables

Parsed once at startup by `Settings` (`settings.py`). If a required one is
missing or empty, startup fails with a validation error that names its field
(`account_id` for `R2_ACCOUNT_ID`), without showing any value.

| Variable               | Required | Meaning                                                                    |
| ---------------------- | -------- | -------------------------------------------------------------------------- |
| `R2_ACCOUNT_ID`        | yes      | Cloudflare account ID. Builds the default endpoint.                        |
| `R2_ACCESS_KEY_ID`     | yes      | Access key ID of an R2 API token.                                          |
| `R2_SECRET_ACCESS_KEY` | yes      | Secret access key of that token. Held as `SecretStr`, never logged.        |
| `R2_BUCKET`            | yes      | Bucket the container reads and writes.                                     |
| `R2_ENDPOINT_URL`      | no       | Overrides `https://<R2_ACCOUNT_ID>.r2.cloudflarestorage.com` (fakes, etc). |

## HTTP API

`GET /health[?key=<object key>]`

```json
{
  "status": "ok",
  "tail_lib_version": "0.0.0",
  "polars_version": "2.2.0",
  "object": { "key": "raw/x.json", "size": 123 }
}
```

`object` is present only when `key` is given. A missing object returns `404`
with `{"error": "object_not_found", "key": "..."}`.

tail-lib reports `0.0.0` because its repo has no tags yet: it uses
setuptools-scm, which falls back to `0.0.0`.

## Docker image

Cloudflare Containers run **linux/amd64**. On Apple Silicon, build for that
platform explicitly:

```sh
cd services/processing
docker build --platform linux/amd64 -t quarry-processing:dev .
docker run --rm -p 8080:8080 \
  -e R2_ACCOUNT_ID -e R2_ACCESS_KEY_ID -e R2_SECRET_ACCESS_KEY -e R2_BUCKET \
  quarry-processing:dev
```

The image listens on port 8080 and runs as a non-root user. The builder stage
has uv and git (tail-lib is a git dependency). The runtime stage gets only the
finished `.venv` on top of `python:3.14-slim`.

## Wiring into Alchemy

Notes for writing the `Cloudflare.Container` resource and the Worker proxy in
`infra/quarry`. Paths are relative to
`node_modules/.pnpm/@alchemy.run+cloudflare@2.0.0-beta.87_*/node_modules/@alchemy.run/cloudflare/src/Containers/`.

- **Image source: build from this directory.** Set `context` to
  `services/processing`. `dockerfile` defaults to `<context>/Dockerfile`, so it
  can be left out. This is the "build your own Dockerfile" source, which has no
  Effect bundling and no `.make()`: the props go inline on the class.
  - The three image sources (`main`, `context`/`dockerfile`, `image`):
    `Container.ts:445-457`.
  - A `context` example: `Container.ts:479-487`.
  - A Python image built with `context: "./python"`: `Container.ts:325-328`.
  - The prop definitions: `ContainerApplication.ts:367-384`.
  - From `infra/quarry/alchemy.run.ts`, this would be something like
    `` `${import.meta.dirname}/../../services/processing` ``.
- **Platform.** Alchemy builds and pulls for `linux/amd64`, the platform
  Cloudflare runs (`Container.ts:598-618`, `ContainerApplication.ts:396-400`).
  Nothing to set.
- **Port.** The app listens on 8080. Declare `ports: [{ name: "http", port: 8080 }]`:
  - an example with `ports`: `Container.ts:700-707`;
  - the prop: `ContainerApplication.ts:196-198`;
  - from a Durable Object, reach it with `getTcpPort(8080)`
    (`Container.ts:861-889`);
  - with the async-Worker style (`@cloudflare/containers`), set
    `defaultPort = 8080` instead (`Container.ts:211-269`).
- **Env and secrets.** A container has no bindings. All four `R2_*` variables
  must reach it through `env`, which becomes the process environment for
  `context`-built images too (`Container.ts:690-708`).
  - Wrap `R2_SECRET_ACCESS_KEY` (and probably `R2_ACCESS_KEY_ID`) in `Redacted`.
    That keeps it encrypted in state and out of plan output.
  - Use the `Effect.gen` props form to thread the bucket's name into
    `R2_BUCKET` (`Container.ts:710-732`; also `Container.ts:92-118`).
    `RawMarketDataBucket` in `infra/quarry/src/buckets.ts` is the obvious
    candidate.
  - Lower-level `environmentVariables` and `secrets` (stored-secret references)
    also exist: `ContainerApplication.ts:147-149` and `:169-171`.
- **Outbound network.** The container calls R2's S3 endpoint over the public
  internet, so it needs outbound access. On the native Durable Object path,
  start it with `enableInternet: true` (`Container.ts:778-779`, `:828`).
- **Instance type.** The default is `"lite"`: 1/16 vCPU, 256 MiB and 2 GB disk
  (`ContainerApplication.ts:130-137`).
  - That is probably enough for `/health`, but tight for polars, numpy and
    scipy on real series.
  - Expect to need `"basic"` or `"standard-1"`. Valid names are in
    `@distilled.cloud/cloudflare/src/services/containers.ts:235-244`.
  - `vcpu` / `memory` / `disk` overrides are at `ContainerApplication.ts:150-167`.
- **Scaling.** `maxInstances` defaults to 20 (`ContainerApplication.ts:117-124`).
  For a spike, 1–2 keeps costs predictable.
- **Build cache (optional).** `build: { cache: true }` keeps layers in the
  registry, so fresh CI builders don't redo the dependency install
  (`Container.ts:541-555`). Alchemy also suggests pinning base images
  (`Container.ts:570-573`). The Dockerfile takes `--build-arg PYTHON_IMAGE=...`
  for a digest-pinned base.
